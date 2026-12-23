import json
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from sqlalchemy.exc import SQLAlchemyError

from database import SessionLocal
import models
from schemas import UpdateStockInput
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
    stock_updater: Callable[..., dict],
    session_factory=None,
    now: datetime | None = None,
) -> dict:
    if decision not in {"approve", "reject"}:
        raise ValueError("decision harus 'approve' atau 'reject'.")

    factory = SessionLocal if session_factory is None else session_factory
    current_time = utc_now() if now is None else now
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
        action_input = UpdateStockInput.model_validate(
            pending.get("input")
        ).model_dump()
        details = pending.get("details", {})
        expected_stock = details.get("old_stock")
        if pending.get("action") != "update_stock" or type(expected_stock) is not int:
            raise ApprovalStateError(
                409,
                {
                    "run_id": run_id,
                    "status": run.status,
                    "error": "Data persetujuan tidak valid.",
                },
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
                "Persetujuan ditolak; stok tidak diubah.",
            )

    try:
        stock_result = stock_updater(
            **action_input,
            expected_current_stock=expected_stock,
        )
    except StockConflictError as exc:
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
            f"Tool update_stock gagal ({type(exc).__name__}).",
            pending,
            session_factory=factory,
        )

    return _finish_run(
        _open_session(factory),
        run_id,
        "completed",
        pending,
        stock_result,
        (
            f"Stok {action_input['sku']} di {action_input['warehouse']} "
            f"diubah dari {expected_stock} menjadi {action_input['new_stock']}."
        ),
        result=stock_result,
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
        trace.append({
            "run_id": run_id,
            "step": next_step,
            "action": "update_stock",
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
            tool_name="update_stock",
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
    message = "Persetujuan sudah kedaluwarsa; jalankan task baru untuk meminta persetujuan lagi."
    run.status = "expired"
    trace = _decode_json(run.trace_json, [])
    next_step = max((item["step"] for item in trace), default=0) + 1
    observation = {"error_type": "approval_expired", "message": message}
    trace.append({
        "run_id": run.run_id,
        "step": next_step,
        "action": "update_stock",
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
        tool_name="update_stock",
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
