from datetime import timedelta
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import sessionmaker

import approval_service
import main
from main import app
from approval_service import (
    ApprovalStateError,
    get_run_approval,
    resolve_run_approval,
    save_pending_run,
    utc_now,
)
from database import Base
from harness import run_harness
from tool_registry import TOOLS_BY_NAME


@pytest.fixture
def session_factory():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    yield sessionmaker(bind=engine)
    engine.dispose()


def _save_pending(session_factory, run_id="run-approval", expires_at=None):
    details = {
        "action": "update_stock",
        "sku": "A1",
        "warehouse": "Main",
        "old_stock": 4,
        "new_stock": 20,
        "expires_at": "later",
    }
    trace = [{
        "run_id": run_id,
        "step": 1,
        "action": "update_stock",
        "input": {"sku": "A1", "warehouse": "Main", "new_stock": 20},
        "observation": {"approval": details},
        "status": "awaiting_approval",
    }]
    save_pending_run(
        run_id,
        "update stock",
        trace,
        {
            "action": "update_stock",
            "input": {"sku": "A1", "warehouse": "Main", "new_stock": 20},
            "details": details,
        },
        expires_at or (utc_now() + timedelta(minutes=15)),
        session_factory,
    )


def test_approval_executes_saved_arguments_once(session_factory):
    _save_pending(session_factory)
    calls = []

    def update_stock(**kwargs):
        calls.append(kwargs)
        return {"sku": kwargs["sku"], "old_stock": 4, "new_stock": 20}

    result = resolve_run_approval(
        "run-approval", "approve", update_stock, session_factory
    )

    assert result["status"] == "completed"
    assert calls == [{
        "sku": "A1",
        "warehouse": "Main",
        "new_stock": 20,
        "expected_current_stock": 4,
    }]
    with pytest.raises(ApprovalStateError) as error:
        resolve_run_approval(
            "run-approval", "approve", update_stock, session_factory
        )
    assert error.value.status_code == 409
    assert len(calls) == 1


def test_rejection_and_expiration_never_run_stock_tool(session_factory):
    _save_pending(session_factory, "run-rejected")
    _save_pending(
        session_factory,
        "run-expired",
        expires_at=utc_now() - timedelta(seconds=1),
    )
    calls = []
    updater = lambda **kwargs: calls.append(kwargs)

    rejected = resolve_run_approval(
        "run-rejected", "reject", updater, session_factory
    )
    expired = resolve_run_approval(
        "run-expired", "approve", updater, session_factory
    )

    assert rejected["status"] == "rejected"
    assert expired["status"] == "expired"
    assert get_run_approval("run-expired", session_factory)["status"] == "expired"
    assert calls == []


def test_stock_conflict_is_persisted_as_failure(session_factory):
    from tools import StockConflictError

    _save_pending(session_factory)

    def conflict(**kwargs):
        raise StockConflictError("stock changed")

    result = resolve_run_approval(
        "run-approval", "approve", conflict, session_factory
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "stock_conflict"
    assert get_run_approval("run-approval", session_factory)["status"] == "failed"


def test_approval_api_accepts_decision_and_rejects_duplicate(
    session_factory, monkeypatch
):
    monkeypatch.setattr(approval_service, "SessionLocal", session_factory)
    _save_pending(session_factory, "run-api")
    client = TestClient(app)

    first = client.post(
        "/runs/run-api/approval",
        json={"decision": "reject"},
    )
    second = client.post(
        "/runs/run-api/approval",
        json={"decision": "approve"},
    )

    assert first.status_code == 200
    assert first.json()["status"] == "rejected"
    assert second.status_code == 409
    assert second.json()["detail"]["status"] == "rejected"


def test_run_task_api_returns_completed_status_without_gemini(monkeypatch):
    monkeypatch.setattr(
        main,
        "run_harness",
        lambda task: run_harness(
            task,
            decision_provider=lambda *_: {
                "action": "final",
                "action_input": {"answer": "Selesai."},
            },
            step_logger=lambda *_: None,
        ),
    )

    response = TestClient(app).post("/run-task", json={"command": "finish"})

    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert response.json()["answer"] == "Selesai."


def test_run_task_api_returns_failed_status(monkeypatch):
    monkeypatch.setattr(
        main,
        "run_harness",
        lambda task: run_harness(
            task,
            decision_provider=lambda *_: {
                "action": "not_registered",
                "action_input": {},
            },
            step_logger=lambda *_: None,
            run_id="run-api-failed",
        ),
    )

    response = TestClient(app).post("/run-task", json={"command": "fail"})

    assert response.status_code == 200
    assert response.json()["status"] == "failed"
    assert response.json()["error_type"] == "validation_error"
    assert response.json()["trace"][-1]["status"] == "failed"


def test_run_task_api_returns_awaiting_approval_without_executing_tool(
    monkeypatch,
):
    definition = replace(
        TOOLS_BY_NAME["update_stock"],
        handler=lambda **kwargs: pytest.fail("update must wait for approval"),
        approval_details=lambda _: {"current_stock": 4},
    )
    saved = []

    monkeypatch.setattr(
        main,
        "run_harness",
        lambda task: run_harness(
            task,
            decision_provider=lambda *_: {
                "action": "update_stock",
                "action_input": {
                    "sku": "A1",
                    "warehouse": "Main",
                    "new_stock": 20,
                },
            },
            tool_registry={"update_stock": definition},
            step_logger=lambda *_: None,
            approval_saver=lambda *args: saved.append(args),
            run_id="run-api-pending",
        ),
    )

    response = TestClient(app).post(
        "/run-task", json={"command": "update stock"}
    )
    body = response.json()

    assert response.status_code == 200
    assert body["status"] == "awaiting_approval"
    assert body["run_id"] == "run-api-pending"
    assert body["approval"]["old_stock"] == 4
    assert saved[0][0] == "run-api-pending"


def test_agent_runs_migration_creates_table_without_changing_existing_data():
    from pathlib import Path

    migration_path = (
        Path(__file__).parent / "migrations" / "20261224_create_agent_runs.sql"
    )
    migration_sql = migration_path.read_text(encoding="utf-8")
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE execution_logs (id INTEGER PRIMARY KEY, task TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO execution_logs (id, task) VALUES (1, 'keep me')"
        )
        for statement in migration_sql.split(";"):
            if statement.strip():
                connection.exec_driver_sql(statement)
        assert connection.exec_driver_sql(
            "SELECT task FROM execution_logs WHERE id = 1"
        ).scalar_one() == "keep me"
        connection.exec_driver_sql(
            "INSERT INTO agent_runs "
            "(run_id, task, status, trace_json, created_at, updated_at) "
            "VALUES ('run-1', 'task', 'awaiting_approval', '[]', "
            "'2026-01-01', '2026-01-01')"
        )
        stored_status = connection.exec_driver_sql(
            "SELECT status FROM agent_runs WHERE run_id = 'run-1'"
        ).scalar_one()

    assert stored_status == "awaiting_approval"
    engine.dispose()
