import json
from json import JSONDecodeError
from typing import Any, Callable, Mapping

from pydantic import ValidationError

from agent import get_next_decision
from database import SessionLocal
import models
from schemas import AgentDecision, FinalActionInput
from tool_registry import ToolDefinition, TOOLS_BY_NAME


MAX_ITERATIONS = 15
MAX_DECISION_ATTEMPTS = 2


def run_harness(
    task: str,
    decision_provider: Callable[[str, list[dict], str | None], Any] | None = None,
    tool_registry: Mapping[str, ToolDefinition] | None = None,
    step_logger: Callable[[str, int, str, Any, Any], None] | None = None,
    max_iter: int = MAX_ITERATIONS,
) -> dict:
    if type(max_iter) is not int or not 1 <= max_iter <= MAX_ITERATIONS:
        raise ValueError(f"max_iter harus berada di antara 1 dan {MAX_ITERATIONS}.")

    get_decision = (
        get_next_decision if decision_provider is None else decision_provider
    )
    available_tools = TOOLS_BY_NAME if tool_registry is None else tool_registry
    log_step = _log_execution if step_logger is None else step_logger
    trace = []
    purchase_orders = []

    for step in range(1, max_iter + 1):
        decision, action_input, tool_definition, error = _get_valid_decision(
            task, step, trace, get_decision, available_tools, log_step
        )
        if error:
            return {
                "status": "failed",
                "error": error,
                "answer": "Tugas dihentikan karena keputusan agent tidak valid.",
                "purchase_orders": purchase_orders,
                "trace": trace,
            }

        action = decision.action
        if action == "final":
            answer = action_input["answer"]
            trace.append({
                "step": step,
                "action": action,
                "input": action_input,
                "observation": {"answer": answer},
                "status": "completed",
            })
            log_step(task, step, action, action_input, {"answer": answer})
            return {
                "status": "completed",
                "answer": answer,
                "purchase_orders": purchase_orders,
                "trace": trace,
            }

        try:
            observation = tool_definition.handler(**action_input)
        except Exception as exc:
            observation = {"error": str(exc)}

        step_status = "error" if _has_error(observation) else "ok"
        trace.append({
            "step": step,
            "action": action,
            "input": action_input,
            "observation": observation,
            "status": step_status,
        })
        log_step(task, step, action, action_input, observation)
        if (
            isinstance(observation, dict)
            and observation.get("status") == "DRAFT"
            and "po_number" in observation
        ):
            purchase_orders.append(observation)

    return {
        "status": "incomplete",
        "error": f"Tugas belum selesai: batas {max_iter} langkah tercapai.",
        "answer": "Tugas belum selesai karena batas langkah tercapai.",
        "purchase_orders": purchase_orders,
        "trace": trace,
    }


def _get_valid_decision(
    task: str,
    step: int,
    trace: list[dict],
    decision_provider: Callable[[str, list[dict], str | None], Any],
    tool_registry: Mapping[str, ToolDefinition],
    step_logger: Callable[[str, int, str, Any, Any], None],
):
    correction_error = None
    for attempt in range(MAX_DECISION_ATTEMPTS):
        raw_decision = None
        try:
            raw_decision = decision_provider(task, trace, correction_error)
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
        except JSONDecodeError as exc:
            correction_error = f"Respons LLM bukan JSON valid: {exc.msg}"
        except ValueError as exc:
            correction_error = str(exc)

        raw_action = (
            raw_decision.get("action")
            if isinstance(raw_decision, dict)
            and isinstance(raw_decision.get("action"), str)
            else "invalid_decision"
        )
        raw_input = (
            raw_decision.get("action_input")
            if isinstance(raw_decision, dict)
            else None
        )
        status = (
            "retrying"
            if attempt < MAX_DECISION_ATTEMPTS - 1
            else "failed"
        )
        observation = {"error": correction_error}
        trace.append({
            "step": step,
            "action": raw_action,
            "input": raw_input,
            "observation": observation,
            "status": status,
        })
        step_logger(task, step, raw_action, raw_input, observation)

    return None, None, None, (
        "Keputusan agent tidak valid setelah "
        f"{MAX_DECISION_ATTEMPTS} percobaan: {correction_error}"
    )


def _has_error(observation: Any) -> bool:
    return isinstance(observation, dict) and "error" in observation


def _log_execution(task, step_no, tool_name, input_data, output_data):
    """Simpan tiap langkah ke tabel execution_logs."""
    db = SessionLocal()
    try:
        db.add(models.ExecutionLog(
            task=task,
            step_no=step_no,
            tool_name=tool_name,
            input_json=json.dumps(input_data, ensure_ascii=False),
            output_json=json.dumps(output_data, ensure_ascii=False),
        ))
        db.commit()
    finally:
        db.close()
