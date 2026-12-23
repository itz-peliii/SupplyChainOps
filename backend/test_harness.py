import json
import sys
from dataclasses import replace
from types import ModuleType

import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker

from agent import get_next_decision
import harness
from database import Base
from harness import MAX_ITERATIONS, run_harness
from llm_errors import TransientLLMError
from tool_registry import TOOLS_BY_NAME
import models
import tools


def _registry(handler):
    definition = replace(
        TOOLS_BY_NAME["query_inventory"],
        handler=handler,
    )
    return {"query_inventory": definition}


def _named_registry(name, handler):
    definition = replace(TOOLS_BY_NAME[name], handler=handler)
    return {name: definition}


@pytest.mark.parametrize(
    "invalid",
    [
        {
            "thought": "private reasoning must not enter the trace",
            "action": "query_inventory",
            "action_input": {"warehouse": "Main", "unexpected": True},
        },
        {"action": "unknown_tool", "action_input": {}},
        {"action": "final", "action_input": {"purchase_order": None}},
    ],
)
def test_harness_retries_invalid_decision_and_never_executes_tool(invalid):
    decisions = iter([invalid, invalid])
    tool_calls = []
    provider_calls = []
    log_calls = []

    def provide_decision(task, history, correction_error):
        provider_calls.append(correction_error)
        return next(decisions)

    result = run_harness(
        "check stock",
        run_id="run-invalid",
        decision_provider=provide_decision,
        tool_registry=_registry(lambda **kwargs: tool_calls.append(kwargs)),
        step_logger=lambda *args: log_calls.append(args),
    )

    assert result["status"] == "failed"
    assert "tidak valid setelah 2 percobaan" in result["error"]
    assert tool_calls == []
    assert len(provider_calls) == 2
    assert provider_calls[0] is None
    assert provider_calls[1]
    assert all("thought" not in item for item in result["trace"])
    assert all(
        set(item)
        == {"run_id", "step", "action", "input", "observation", "status"}
        for item in result["trace"]
    )
    assert all(item["run_id"] == "run-invalid" for item in result["trace"])
    assert "private reasoning" not in repr(result["trace"])
    assert all(call[0] == "run-invalid" for call in log_calls)
    assert [call[-1] for call in log_calls] == ["retrying", "failed"]


def test_harness_executes_corrected_decision():
    decisions = iter([
        {"action": "query_inventory", "action_input": {"warehouse": ""}},
        {"action": "query_inventory", "action_input": {"warehouse": "Main"}},
        {"action": "final", "action_input": {"answer": "Selesai."}},
    ])
    corrections = []
    tool_calls = []

    def provide_decision(task, history, correction_error):
        corrections.append(correction_error)
        return next(decisions)

    result = run_harness(
        "check stock",
        decision_provider=provide_decision,
        tool_registry=_registry(
            lambda **kwargs: tool_calls.append(kwargs) or []
        ),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "completed"
    assert len(result["trace"]) == 3
    assert result["trace"][0]["status"] == "retrying"
    assert corrections[0] is None
    assert corrections[1]
    assert tool_calls == [{"warehouse": "Main", "low_stock_only": True}]


def test_harness_runs_fake_tool_and_returns_completed_trace():
    decisions = iter([
        {
            "thought": "omit from trace",
            "action": "query_inventory",
            "action_input": {"warehouse": "Main"},
        },
        {"action": "final", "action_input": {"answer": "Selesai."}},
    ])
    tool_calls = []

    result = run_harness(
        "check stock",
        decision_provider=lambda *_: next(decisions),
        tool_registry=_registry(
            lambda **kwargs: tool_calls.append(kwargs) or [{"sku": "A1"}]
        ),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "completed"
    assert result["answer"] == "Selesai."
    assert tool_calls == [{"warehouse": "Main", "low_stock_only": True}]
    assert [entry["status"] for entry in result["trace"]] == [
        "ok",
        "completed",
    ]
    assert all("thought" not in entry for entry in result["trace"])


def test_malformed_llm_json_is_rejected_without_running_a_tool():
    calls = []

    def malformed_response(*_):
        calls.append(True)
        raise json.JSONDecodeError("Expecting value", "{", 0)

    result = run_harness(
        "check stock",
        decision_provider=malformed_response,
        tool_registry=_registry(lambda **_: pytest.fail("tool must not run")),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "validation_error"
    assert len(calls) == 2
    assert [entry["status"] for entry in result["trace"]] == [
        "retrying",
        "failed",
    ]


def test_read_and_calculation_tools_work_without_gemini(monkeypatch):
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    test_session = sessionmaker(bind=engine)
    monkeypatch.setattr(tools, "SessionLocal", test_session)
    with test_session() as session:
        supplier = models.Supplier(name="Supplier")
        product = models.Product(
            sku="A1", name="Item", supplier=supplier
        )
        session.add(models.Inventory(
            product=product,
            warehouse="Main",
            current_stock=2,
            min_stock=5,
        ))
        session.commit()

    decisions = iter([
        {
            "action": "query_inventory",
            "action_input": {"warehouse": "Main"},
        },
        {
            "action": "calculate_restock",
            "action_input": {
                "avg_daily_sales": 2.5,
                "lead_time_days": 4,
                "current_stock": 2,
            },
        },
        {"action": "final", "action_input": {"answer": "Restock dihitung."}},
    ])
    registry = {
        "query_inventory": replace(
            TOOLS_BY_NAME["query_inventory"],
            handler=tools.query_inventory,
        ),
        "calculate_restock": TOOLS_BY_NAME["calculate_restock"],
    }

    result = run_harness(
        "read and calculate",
        decision_provider=lambda *_: next(decisions),
        tool_registry=registry,
        step_logger=lambda *_: None,
    )

    assert result["status"] == "completed"
    assert result["trace"][0]["observation"][0]["sku"] == "A1"
    assert result["trace"][1]["observation"] == {
        "safety_stock": 4,
        "reorder_point": 14,
        "qty_to_order": 12,
    }
    engine.dispose()


def test_harness_reports_incomplete_at_step_limit():
    decision = {
        "action": "query_inventory",
        "action_input": {"warehouse": "Main"},
    }
    calls = []

    result = run_harness(
        "check stock",
        decision_provider=lambda *_: calls.append(True) or decision,
        tool_registry=_registry(lambda **kwargs: []),
        step_logger=lambda *_: None,
        max_iter=2,
    )

    assert result["status"] == "incomplete"
    assert "belum selesai" in result["answer"]
    assert len(result["trace"]) == 3
    assert len(calls) == 2
    assert result["trace"][-1]["status"] == "incomplete"


@pytest.mark.parametrize("max_iter", [0, MAX_ITERATIONS + 1])
def test_harness_rejects_invalid_step_limit(max_iter):
    with pytest.raises(ValueError, match="max_iter"):
        run_harness(
            "check stock",
            decision_provider=lambda *_: None,
            tool_registry={},
            step_logger=lambda *_: None,
            max_iter=max_iter,
        )


def test_agent_assembles_prompt_and_uses_injected_llm(monkeypatch):
    prompts = []
    request_ids = []
    llm_stub = ModuleType("llm")

    def ask_json(prompt, run_id=None):
        prompts.append(prompt)
        request_ids.append(run_id)
        return {"action": "final"}

    llm_stub.ask_json = ask_json
    monkeypatch.setitem(sys.modules, "llm", llm_stub)

    history = [{"step": 1, "action": "query_inventory"}]
    result = get_next_decision(
        "check stock", history, "bad input", run_id="run-agent"
    )

    assert result == {"action": "final"}
    assert '"step": 1' in prompts[0]
    assert "bad input" in prompts[0]
    assert request_ids == ["run-agent"]


def test_transient_llm_failure_is_logged_and_fails_run():
    logs = []

    def fail_decision(*_):
        raise TransientLLMError(
            "LLM timed out",
            code=503,
            attempts=4,
            waited_seconds=7,
        )

    result = run_harness(
        "check stock",
        decision_provider=fail_decision,
        step_logger=lambda *args: logs.append(args),
        run_id="run-llm-error",
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "transient_llm_error"
    assert result["trace"][0]["run_id"] == "run-llm-error"
    assert result["trace"][0]["observation"]["attempts"] == 4
    assert logs[0][0] == "run-llm-error"
    assert logs[0][-1] == "failed"


def test_database_failure_stops_run_immediately():
    calls = []

    def fail_tool(**_):
        raise SQLAlchemyError("database unavailable")

    result = run_harness(
        "check stock",
        decision_provider=lambda *_: calls.append(True) or {
            "action": "query_inventory",
            "action_input": {"warehouse": "Main"},
        },
        tool_registry=_registry(fail_tool),
        step_logger=lambda *_: None,
        run_id="run-db-error",
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "database_error"
    assert len(calls) == 1
    assert result["trace"][0]["status"] == "failed"
    assert result["trace"][0]["run_id"] == "run-db-error"


def test_repeated_read_error_stops_after_one_agent_correction():
    decision = {
        "action": "query_inventory",
        "action_input": {"warehouse": "Missing"},
    }
    calls = []

    result = run_harness(
        "check stock",
        decision_provider=lambda *_: decision,
        tool_registry=_registry(
            lambda **_: calls.append(True) or {"error": "warehouse not found"}
        ),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "repeated_tool_error"
    assert len(calls) == 2
    assert [item["status"] for item in result["trace"]] == [
        "recoverable_error",
        "failed",
    ]


def test_write_tool_error_is_not_retried():
    provider_calls = []
    tool_calls = []

    result = run_harness(
        "update stock",
        decision_provider=lambda *_: provider_calls.append(True) or {
            "action": "create_purchase_order",
            "action_input": {
                "supplier_name": "Supplier",
                "items": [{"sku": "A1", "name": "Item", "qty": 1}],
            },
        },
        tool_registry=_named_registry(
            "create_purchase_order",
            lambda **kwargs: tool_calls.append(kwargs) or {
                "error": "stock not found"
            },
        ),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "tool_failure"
    assert len(provider_calls) == 1
    assert len(tool_calls) == 1


def test_same_write_action_and_input_is_never_executed_twice():
    decision = {
        "action": "create_purchase_order",
        "action_input": {
            "supplier_name": "Supplier",
            "items": [{"sku": "A1", "name": "Item", "qty": 1}],
        },
    }
    tool_calls = []

    result = run_harness(
        "update stock",
        decision_provider=lambda *_: decision,
        tool_registry=_named_registry(
            "create_purchase_order",
            lambda **kwargs: tool_calls.append(kwargs) or {"ok": True},
        ),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "non_idempotent_write_retry"
    assert len(tool_calls) == 1


def test_execution_log_persists_run_id_and_failure_status(monkeypatch):
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    test_session = sessionmaker(bind=engine)
    monkeypatch.setattr(harness, "SessionLocal", test_session)

    harness._log_execution(
        "run-db-log",
        "update stock",
        1,
        "manual_stock_update",
        {"sku": "A1"},
        {"error_type": "database_error", "message": "offline"},
        "failed",
    )

    with test_session() as session:
        log = session.query(harness.models.ExecutionLog).one()
        assert log.run_id == "run-db-log"
        assert log.status == "failed"


def test_update_stock_waits_for_persistent_approval():
    definition = replace(
        TOOLS_BY_NAME["update_stock"],
        handler=lambda **kwargs: pytest.fail("stok tidak boleh diubah sebelum approval"),
        approval_details=lambda _: {"current_stock": 4},
    )
    saved = []
    result = run_harness(
        "update stock",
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
        run_id="run-pending-approval",
    )

    assert result["status"] == "awaiting_approval"
    assert result["run_id"] == "run-pending-approval"
    assert result["approval"]["old_stock"] == 4
    assert result["approval"]["new_stock"] == 20
    assert result["trace"][0]["status"] == "awaiting_approval"
    assert len(saved) == 1
    assert saved[0][0] == "run-pending-approval"
    assert saved[0][3]["input"]["new_stock"] == 20
