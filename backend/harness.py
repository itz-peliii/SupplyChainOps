import json
from json import JSONDecodeError
from typing import Any, Callable, Mapping
from uuid import uuid4

from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from agent import get_next_decision
from approval_service import APPROVAL_TTL, save_pending_run, utc_now
from database import SessionLocal
import models
from llm_errors import LLMError
from schemas import AgentDecision, FinalActionInput
from tool_registry import ToolDefinition, TOOLS_BY_NAME
from tools import StockNotFoundError


MAX_ITERATIONS = 15
MAX_DECISION_ATTEMPTS = 2
DecisionProvider = Callable[[str, list[dict], str | None], Any]
StepLogger = Callable[[str, str, int, str, Any, Any, str], None]
ApprovalSaver = Callable[[str, str, list[dict], dict, Any], None]


def run_harness(
    task: str,
    decision_provider: DecisionProvider | None = None,
    tool_registry: Mapping[str, ToolDefinition] | None = None,
    step_logger: StepLogger | None = None,
    approval_saver: ApprovalSaver | None = None,
    max_iter: int = MAX_ITERATIONS,
    run_id: str | None = None,
) -> dict:
    if type(max_iter) is not int or not 1 <= max_iter <= MAX_ITERATIONS:
        raise ValueError(f"max_iter harus berada di antara 1 dan {MAX_ITERATIONS}.")

    run_id = run_id or str(uuid4())
    if decision_provider is None:
        def get_decision(task, history, correction_error):
            return get_next_decision(
                task, history, correction_error, run_id=run_id
            )
    else:
        get_decision = decision_provider
    available_tools = TOOLS_BY_NAME if tool_registry is None else tool_registry
    log_step = _log_execution if step_logger is None else step_logger
    save_approval = save_pending_run if approval_saver is None else approval_saver
    trace = []
    purchase_orders = []
    recoverable_errors_seen = set()

    for step in range(1, max_iter + 1):
        decision, action_input, tool_definition, error = _get_valid_decision(
            run_id, task, step, trace, get_decision, available_tools, log_step
        )
        if error is not None:
            return _failed_result(run_id, error, purchase_orders, trace)

        action = decision.action
        if action == "final":
            answer = action_input["answer"]
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                {"answer": answer},
                "completed",
                trace,
                log_step,
            )
            return {
                "run_id": run_id,
                "status": "completed",
                "answer": answer,
                "purchase_orders": purchase_orders,
                "trace": trace,
            }

        if not tool_definition.read_only and not tool_definition.requires_approval:
            error = {
                "error_type": "approval_required",
                "message": (
                    f"Tool tulis '{action}' tidak memiliki kontrak approval; "
                    "aksi tidak dijalankan."
                ),
            }
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                error,
                "failed",
                trace,
                log_step,
            )
            return _failed_result(run_id, error, purchase_orders, trace)

        if tool_definition.requires_approval:
            try:
                if tool_definition.approval_details is None:
                    raise ValueError(
                        f"Tool '{action}' tidak memiliki pembuat detail approval."
                    )
                approval_snapshot = tool_definition.approval_details(action_input)
                if not isinstance(approval_snapshot, dict):
                    raise ValueError(
                        f"Detail approval tool '{action}' harus berupa objek."
                    )
            except StockNotFoundError as exc:
                error = {
                    "error_type": "stock_not_found",
                    "message": str(exc),
                }
                _record_step(
                    run_id, task, step, action, action_input, error, "failed",
                    trace, log_step,
                )
                return _failed_result(run_id, error, purchase_orders, trace)
            except SQLAlchemyError as exc:
                error = {
                    "error_type": "database_error",
                    "message": (
                        f"Gagal menyiapkan approval untuk tool '{action}' "
                        f"({type(exc).__name__})."
                    ),
                }
                _record_step(
                    run_id, task, step, action, action_input, error, "failed",
                    trace, log_step,
                )
                return _failed_result(run_id, error, purchase_orders, trace)
            except Exception as exc:
                error = {
                    "error_type": "approval_snapshot_failure",
                    "message": (
                        f"Gagal menyiapkan detail approval untuk tool "
                        f"'{action}' ({type(exc).__name__})."
                    ),
                }
                _record_step(
                    run_id, task, step, action, action_input, error, "failed",
                    trace, log_step,
                )
                return _failed_result(run_id, error, purchase_orders, trace)

            expires_at = utc_now() + APPROVAL_TTL
            approval = {
                **approval_snapshot,
                "action": action,
                "expires_at": expires_at.isoformat() + "Z",
            }
            if action == "update_stock":
                approval.setdefault(
                    "old_stock", approval.get("current_stock")
                )
                approval.setdefault("sku", action_input["sku"])
                approval.setdefault("warehouse", action_input["warehouse"])
                approval.setdefault("new_stock", action_input["new_stock"])
            pending_action = {
                "action": action,
                "input": action_input,
                "details": approval,
            }
            observation = {"approval": approval}
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                observation,
                "awaiting_approval",
                trace,
                log_step,
            )
            try:
                save_approval(
                    run_id,
                    task,
                    trace,
                    pending_action,
                    expires_at,
                )
            except SQLAlchemyError as exc:
                error = {
                    "error_type": "database_error",
                    "message": (
                        f"Gagal menyimpan aksi yang menunggu persetujuan "
                        f"({type(exc).__name__})."
                    ),
                }
                trace[-1]["observation"] = error
                trace[-1]["status"] = "failed"
                log_step(
                    run_id, task, step, action, action_input, error, "failed"
                )
                return _failed_result(run_id, error, purchase_orders, trace)
            return {
                "run_id": run_id,
                "status": "awaiting_approval",
                "answer": f"Aksi '{action}' menunggu persetujuan pengguna.",
                "approval": approval,
                "purchase_orders": purchase_orders,
                "trace": trace,
            }

        try:
            observation = tool_definition.handler(**action_input)
        except SQLAlchemyError as exc:
            error = {
                "error_type": "database_error",
                "message": (
                    f"Kegagalan database pada tool '{action}' "
                    f"({type(exc).__name__})."
                ),
            }
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                error,
                "failed",
                trace,
                log_step,
            )
            return _failed_result(run_id, error, purchase_orders, trace)
        except Exception as exc:
            error = {
                "error_type": "tool_failure",
                "message": f"Tool '{action}' gagal ({type(exc).__name__}).",
            }
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                error,
                "failed",
                trace,
                log_step,
            )
            return _failed_result(run_id, error, purchase_orders, trace)

        if _has_error(observation):
            error_key = _action_signature(action, action_input, observation)
            if not tool_definition.read_only:
                error = {
                    "error_type": "tool_failure",
                    "message": (
                        f"Tool tulis '{action}' mengembalikan error; run "
                        "dihentikan dan tool tidak diulang."
                    ),
                }
                _record_step(
                    run_id,
                    task,
                    step,
                    action,
                    action_input,
                    {"error": error, "observation": observation},
                    "failed",
                    trace,
                    log_step,
                )
                return _failed_result(run_id, error, purchase_orders, trace)
            if error_key in recoverable_errors_seen:
                error = {
                    "error_type": "repeated_tool_error",
                    "message": (
                        f"Tool '{action}' mengulangi error yang sama; "
                        "run dihentikan."
                    ),
                }
                _record_step(
                    run_id,
                    task,
                    step,
                    action,
                    action_input,
                    {"error": error, "observation": observation},
                    "failed",
                    trace,
                    log_step,
                )
                return _failed_result(run_id, error, purchase_orders, trace)

            recoverable_errors_seen.add(error_key)
            _record_step(
                run_id,
                task,
                step,
                action,
                action_input,
                observation,
                "recoverable_error",
                trace,
                log_step,
            )
            continue

        _record_step(
            run_id,
            task,
            step,
            action,
            action_input,
            observation,
            "ok",
            trace,
            log_step,
        )
        if (
            isinstance(observation, dict)
            and observation.get("status") == "DRAFT"
            and "po_number" in observation
        ):
            purchase_orders.append(observation)

    error = {
        "error_type": "iteration_limit",
        "message": f"Tugas belum selesai: batas {max_iter} langkah tercapai.",
    }
    _record_step(
        run_id,
        task,
        max_iter,
        "iteration_limit",
        None,
        error,
        "incomplete",
        trace,
        log_step,
    )
    return {
        "run_id": run_id,
        "status": "incomplete",
        "error_type": error["error_type"],
        "error": error["message"],
        "answer": "Tugas belum selesai karena batas langkah tercapai.",
        "purchase_orders": purchase_orders,
        "trace": trace,
    }


def _get_valid_decision(
    run_id: str,
    task: str,
    step: int,
    trace: list[dict],
    decision_provider: DecisionProvider,
    tool_registry: Mapping[str, ToolDefinition],
    step_logger: StepLogger,
):
    correction_error = None
    for attempt in range(MAX_DECISION_ATTEMPTS):
        raw_decision = None
        try:
            raw_decision = decision_provider(task, trace, correction_error)
        except JSONDecodeError as exc:
            correction_error = f"Respons LLM bukan JSON valid: {exc.msg}"
        except LLMError as exc:
            error = {
                "error_type": exc.error_type,
                "message": str(exc),
                "code": exc.code,
                "attempts": exc.attempts,
                "waited_seconds": exc.waited_seconds,
            }
            _record_step(
                run_id,
                task,
                step,
                "llm_request",
                None,
                error,
                "failed",
                trace,
                step_logger,
            )
            return None, None, None, error
        except Exception as exc:
            error = {
                "error_type": "llm_failure",
                "message": (
                    "Permintaan keputusan LLM gagal "
                    f"({type(exc).__name__})."
                ),
            }
            _record_step(
                run_id,
                task,
                step,
                "llm_request",
                None,
                error,
                "failed",
                trace,
                step_logger,
            )
            return None, None, None, error
        else:
            try:
                decision = AgentDecision.model_validate(raw_decision)
                if decision.action == "final":
                    action_input = FinalActionInput.model_validate(
                        decision.action_input
                    ).model_dump()
                    tool_definition = None
                else:
                    tool_definition = tool_registry.get(decision.action)
                    if tool_definition is None:
                        raise ValueError(
                            f"Aksi tool '{decision.action}' tidak dikenal."
                        )
                    action_input = tool_definition.input_model.model_validate(
                        decision.action_input
                    ).model_dump()
                return decision, action_input, tool_definition, None
            except ValidationError as exc:
                correction_error = "; ".join(
                    f"{'.'.join(str(part) for part in error['loc'])}: "
                    f"{error['msg']}"
                    for error in exc.errors()
                )
            except ValueError as exc:
                correction_error = str(exc)

        raw_action = (
            raw_decision.get("action")
            if isinstance(raw_decision, dict)
            and isinstance(raw_decision.get("action"), str)
            else "invalid_decision"
        )
        raw_input = (
            _safe_invalid_input(raw_decision.get("action_input"))
            if isinstance(raw_decision, dict)
            else None
        )
        status = "retrying" if attempt < MAX_DECISION_ATTEMPTS - 1 else "failed"
        error = {
            "error_type": "validation_error",
            "message": correction_error,
        }
        _record_step(
            run_id,
            task,
            step,
            raw_action,
            raw_input,
            error,
            status,
            trace,
            step_logger,
        )
        if status == "failed":
            return None, None, None, {
                "error_type": "validation_error",
                "message": (
                    "Keputusan agent tidak valid setelah "
                    f"{MAX_DECISION_ATTEMPTS} percobaan: {correction_error}"
                ),
            }

    raise RuntimeError("Decision validation loop exited unexpectedly.")


def _action_signature(action: str, action_input: Any, error: Any = None) -> str:
    return json.dumps(
        [action, action_input, error],
        ensure_ascii=False,
        sort_keys=True,
    )


def _safe_invalid_input(action_input: Any) -> Any:
    if isinstance(action_input, dict):
        return {"provided_fields": sorted(str(key) for key in action_input)}
    if action_input is None:
        return None
    return {"provided_type": type(action_input).__name__}


def _has_error(observation: Any) -> bool:
    return isinstance(observation, dict) and "error" in observation


def _record_step(
    run_id: str,
    task: str,
    step: int,
    action: str,
    action_input: Any,
    observation: Any,
    status: str,
    trace: list[dict],
    step_logger: StepLogger,
):
    trace.append({
        "run_id": run_id,
        "step": step,
        "action": action,
        "input": action_input,
        "observation": observation,
        "status": status,
    })
    step_logger(run_id, task, step, action, action_input, observation, status)


def _failed_result(run_id, error, purchase_orders, trace):
    return {
        "run_id": run_id,
        "status": "failed",
        "error_type": error["error_type"],
        "error": error["message"],
        "answer": "Tugas gagal sebelum selesai.",
        "purchase_orders": purchase_orders,
        "trace": trace,
    }


def _log_execution(run_id, task, step_no, tool_name, input_data, output_data, status):
    """Simpan setiap langkah beserta run_id dan statusnya."""
    db = SessionLocal()
    try:
        db.add(models.ExecutionLog(
            run_id=run_id,
            task=task,
            step_no=step_no,
            tool_name=tool_name,
            input_json=json.dumps(input_data, ensure_ascii=False),
            output_json=json.dumps(output_data, ensure_ascii=False),
            status=status,
        ))
        db.commit()
    finally:
        db.close()
