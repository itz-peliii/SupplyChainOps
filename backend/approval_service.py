import json
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Mapping

from sqlalchemy.exc import SQLAlchemyError
from pydantic import ValidationError

from database import SessionLocal
import models
from order_service import (
    InsufficientStockError,
    OrderServiceError,
    RecordNotFoundError,
)
from tool_registry import TOOLS_BY_NAME, ToolDefinition
from tools import StockConflictError, StockNotFoundError


APPROVAL_TTL = timedelta(minutes=15)


class ApprovalStateError(Exception):
    def __init__(self, status_code: int, payload: dict):
        super().__init__(payload["error"])
        self.status_code = status_code
        self.payload = payload


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def save_pending_run(
    run_id: str,
    task: str,
    trace: list[dict],
    pending_action: dict,
    expires_at: datetime,
    session_factory=None,
):
    factory = SessionLocal if session_factory is None else session_factory
    with factory() as db:
        db.add(models.AgentRun(
            run_id=run_id,
            task=task,
            status="awaiting_approval",
            trace_json=json.dumps(trace, ensure_ascii=False),
            pending_action_json=json.dumps(pending_action, ensure_ascii=False),
            expires_at=expires_at,
        ))
        db.commit()


def get_run_approval(run_id: str, session_factory=None) -> dict:
    factory = SessionLocal if session_factory is None else session_factory
    with factory() as db:
        run = db.get(models.AgentRun, run_id)
        if run is None:
            raise ApprovalStateError(
                404, {"run_id": run_id, "error": "Run tidak ditemukan."}
            )
        if run.status == "awaiting_approval" and run.expires_at <= utc_now():
            return _expire_run(db, run)

        pending = _decode_json(run.pending_action_json, {})
        result = _decode_json(run.result_json, {})
        return {
            "run_id": run.run_id,
            "status": run.status,
            "approval": pending.get("details"),
            "trace": _decode_json(run.trace_json, []),
            "answer": result.get("answer"),
            "error": result.get("error"),
            "error_type": result.get("error_type"),
            "result": result.get("result"),
        }


def resolve_run_approval(
    run_id: str,
    decision: str,
    stock_updater: Callable[..., dict] | None = None,
    session_factory=None,
    now: datetime | None = None,
    tool_registry: Mapping[str, ToolDefinition] | None = None,
) -> dict:
    if decision not in {"approve", "reject"}:
        raise ValueError("decision harus 'approve' atau 'reject'.")

    factory = SessionLocal if session_factory is None else session_factory
    current_time = utc_now() if now is None else now
    registry = TOOLS_BY_NAME if tool_registry is None else tool_registry
    handler = None
    action = None
    action_input = None
    pending = None
    expected_stock = None
    with factory() as db:
        run = db.get(models.AgentRun, run_id)
        if run is None:
            raise ApprovalStateError(
                404, {"run_id": run_id, "error": "Run tidak ditemukan."}
            )
        if run.status != "awaiting_approval":
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Aksi ini sudah diputuskan atau run sudah selesai.",
                },
            )
        if run.expires_at <= current_time:
            return _expire_run(db, run)

        pending = _decode_json(run.pending_action_json, {})
        action = pending.get("action")
        definition = registry.get(action) if isinstance(action, str) else None
        if (
            definition is None
            or definition.read_only
            or not definition.requires_approval
        ):
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Tool persetujuan tidak dikenal atau tidak diizinkan.",
                },
            )
        try:
            action_input = definition.input_model.model_validate(
                pending.get("input")
            ).model_dump()
        except ValidationError as exc:
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Argumen tersimpan tidak valid untuk tool yang disetujui.",
                },
            ) from exc

        details = pending.get("details")
        if not isinstance(details, dict):
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Detail persetujuan tersimpan tidak valid.",
                },
            )
        if action == "update_stock":
            expected_stock = details.get("old_stock")
            if (
                type(expected_stock) is not int
                or expected_stock < 0
                or details.get("new_stock") != action_input.get("new_stock")
            ):
                raise ApprovalStateError(
                    409,
                    {
                        "run_id": run_id,
                        "status": run.status,
                        "error": "Data persetujuan stok tidak valid.",
                    },
                )

        try:
            if definition.approval_arguments is None:
                execution_arguments = action_input
            else:
                execution_arguments = definition.approval_arguments(
                    action_input, details
                )
            if not isinstance(execution_arguments, dict):
                raise TypeError("approval_arguments harus mengembalikan objek.")
        except Exception as exc:
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Argumen eksekusi approval tersimpan tidak valid.",
                },
            ) from exc

        handler = (
            stock_updater
            if action == "update_stock" and stock_updater is not None
            else definition.handler
        )

        target_status = "executing" if decision == "approve" else "rejected"
        claimed = (
            db.query(models.AgentRun)
            .filter(
                models.AgentRun.run_id == run_id,
                models.AgentRun.status == "awaiting_approval",
                models.AgentRun.expires_at > current_time,
            )
            .update(
                {
                    models.AgentRun.status: target_status,
                    models.AgentRun.updated_at: current_time,
                },
                synchronize_session=False,
            )
        )
        if claimed != 1:
            db.rollback()
            current = db.get(models.AgentRun, run_id)
            if (
                current is not None
                and current.status == "awaiting_approval"
                and current.expires_at <= current_time
            ):
                return _expire_run(db, current)
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": current.status if current else "missing",
                    "error": "Persetujuan sudah diproses oleh permintaan lain.",
                },
            )
        db.commit()

        if decision == "reject":
            return _finish_run(
                db,
                run_id,
                "rejected",
                pending,
                {"decision": "rejected"},
                f"Persetujuan untuk '{action}' ditolak; aksi tidak dijalankan.",
            )

    try:
        result = handler(**execution_arguments)
        if isinstance(result, dict) and "error" in result:
            raise RuntimeError(str(result["error"]))
    except StockConflictError as exc:
        return _finish_failed_run(
            run_id,
            "stock_conflict",
            str(exc),
            pending,
            session_factory=factory,
        )
    except InsufficientStockError as exc:
        return _finish_failed_run(
            run_id,
            "stock_conflict",
            str(exc),
            pending,
            session_factory=factory,
        )
    except StockNotFoundError as exc:
        return _finish_failed_run(
            run_id,
            "stock_not_found",
            str(exc),
            pending,
            session_factory=factory,
        )
    except RecordNotFoundError as exc:
        return _finish_failed_run(
            run_id,
            "resource_not_found",
            str(exc),
            pending,
            session_factory=factory,
        )
    except OrderServiceError as exc:
        return _finish_failed_run(
            run_id,
            "tool_failure",
            str(exc),
            pending,
            session_factory=factory,
        )
    except SQLAlchemyError as exc:
        return _finish_failed_run(
            run_id,
            "database_error",
            f"Kegagalan database saat menjalankan persetujuan ({type(exc).__name__}).",
            pending,
            session_factory=factory,
        )
    except Exception as exc:
        return _finish_failed_run(
            run_id,
            "tool_failure",
            f"Tool '{action}' gagal ({type(exc).__name__}).",
            pending,
            session_factory=factory,
        )

    answer = _approval_success_answer(action, action_input, result, expected_stock)
    return _finish_run(
        _open_session(factory),
        run_id,
        "completed",
        pending,
        result,
        answer,
        result=result,
    )


def _finish_failed_run(
    run_id: str,
    error_type: str,
    message: str,
    pending: dict,
    session_factory,
) -> dict:
    db = _open_session(session_factory)
    return _finish_run(
        db,
        run_id,
        "failed",
        pending,
        {"error_type": error_type, "message": message},
        "Persetujuan gagal; periksa detail error.",
        error_type=error_type,
        error=message,
    )


def _approval_success_answer(
    action: str,
    action_input: dict,
    result: Any,
    expected_stock: int | None,
) -> str:
    if action == "update_stock":
        return (
            f"Stok {action_input['sku']} di {action_input['warehouse']} "
            f"diubah dari {expected_stock} menjadi "
            f"{action_input['new_stock']}."
        )
    if action == "create_customer_order" and isinstance(result, dict):
        return f"Draft order pelanggan {result.get('order_id')} berhasil dibuat."
    if action == "create_purchase_order" and isinstance(result, dict):
        return f"Draft PO {result.get('purchase_order_id')} berhasil dibuat."
    return f"Aksi '{action}' berhasil dijalankan setelah disetujui."


def _finish_run(
    db,
    run_id: str,
    status: str,
    pending: dict,
    observation: dict,
    answer: str,
    result: dict | None = None,
    error_type: str | None = None,
    error: str | None = None,
) -> dict:
    try:
        run = db.get(models.AgentRun, run_id)
        if run is None:
            raise ApprovalStateError(
                404, {"run_id": run_id, "error": "Run tidak ditemukan."}
            )
        trace = _decode_json(run.trace_json, [])
        next_step = max((item["step"] for item in trace), default=0) + 1
        action = pending.get("action", "unknown_tool")
        trace.append({
            "run_id": run_id,
            "step": next_step,
            "action": action,
            "input": pending.get("input"),
            "observation": observation,
            "status": status,
        })
        response = {
            "run_id": run_id,
            "status": status,
            "answer": answer,
            "approval": pending.get("details"),
            "result": result,
            "error_type": error_type,
            "error": error,
            "trace": trace,
        }
        run.status = status
        run.trace_json = json.dumps(trace, ensure_ascii=False)
        run.result_json = json.dumps(response, ensure_ascii=False)
        run.updated_at = utc_now()
        db.add(models.ExecutionLog(
            run_id=run_id,
            task=run.task,
            step_no=next_step,
            tool_name=action,
            input_json=json.dumps(pending.get("input"), ensure_ascii=False),
            output_json=json.dumps(observation, ensure_ascii=False),
            status=status,
        ))
        db.commit()
        return response
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _expire_run(db, run) -> dict:
    pending = _decode_json(run.pending_action_json, {})
    action = pending.get("action", "unknown_tool")
    message = "Persetujuan sudah kedaluwarsa; jalankan task baru untuk meminta persetujuan lagi."
    run.status = "expired"
    trace = _decode_json(run.trace_json, [])
    next_step = max((item["step"] for item in trace), default=0) + 1
    observation = {"error_type": "approval_expired", "message": message}
    trace.append({
        "run_id": run.run_id,
        "step": next_step,
        "action": action,
        "input": pending.get("input"),
        "observation": observation,
        "status": "expired",
    })
    response = {
        "run_id": run.run_id,
        "status": "expired",
        "answer": message,
        "approval": pending.get("details"),
        "error_type": "approval_expired",
        "error": message,
        "trace": trace,
    }
    run.trace_json = json.dumps(trace, ensure_ascii=False)
    run.result_json = json.dumps(response, ensure_ascii=False)
    run.updated_at = utc_now()
    db.add(models.ExecutionLog(
        run_id=run.run_id,
        task=run.task,
        step_no=next_step,
        tool_name=action,
        input_json=json.dumps(pending.get("input"), ensure_ascii=False),
        output_json=json.dumps(observation, ensure_ascii=False),
        status="expired",
    ))
    db.commit()
    return response


def _decode_json(value: str | None, default: Any):
    return json.loads(value) if value else default


def _open_session(session_factory):
    return session_factory()
