import sys
from dataclasses import replace
from types import ModuleType

import pytest

from agent import get_next_decision
from harness import MAX_ITERATIONS, run_harness
from tool_registry import TOOLS_BY_NAME


def _registry(handler):
    definition = replace(
        TOOLS_BY_NAME["query_inventory"],
        handler=handler,
    )
    return {"query_inventory": definition}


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

    def provide_decision(task, history, correction_error):
        provider_calls.append(correction_error)
        return next(decisions)

    result = run_harness(
        "check stock",
        decision_provider=provide_decision,
        tool_registry=_registry(lambda **kwargs: tool_calls.append(kwargs)),
        step_logger=lambda *_: None,
    )

    assert result["status"] == "failed"
    assert "tidak valid setelah 2 percobaan" in result["error"]
    assert tool_calls == []
    assert len(provider_calls) == 2
    assert provider_calls[0] is None
    assert provider_calls[1]
    assert all("thought" not in item for item in result["trace"])
    assert all(
        set(item) == {"step", "action", "input", "observation", "status"}
        for item in result["trace"]
    )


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
    assert len(result["trace"]) == 2
    assert len(calls) == 2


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
    llm_stub = ModuleType("llm")
    llm_stub.ask_json = lambda prompt: prompts.append(prompt) or {"action": "final"}
    monkeypatch.setitem(sys.modules, "llm", llm_stub)

    history = [{"step": 1, "action": "query_inventory"}]
    result = get_next_decision("check stock", history, "bad input")

    assert result == {"action": "final"}
    assert '"step": 1' in prompts[0]
    assert "bad input" in prompts[0]
