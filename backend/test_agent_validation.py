import importlib
import sys
from dataclasses import replace
from types import ModuleType

import pytest
from pydantic import ValidationError

from schemas import (
    AgentDecision,
    CalculateRestockInput,
    CreatePurchaseOrderInput,
    FinalActionInput,
    GetSalesAverageInput,
    QueryInventoryInput,
    UpdateStockInput,
)
from tool_registry import TOOL_REGISTRY, format_tools_doc


@pytest.fixture
def agent_module(monkeypatch):
    llm_stub = ModuleType("llm")
    llm_stub.ask_json = lambda *_: None
    monkeypatch.setitem(sys.modules, "llm", llm_stub)

    existing_agent = sys.modules.pop("agent", None)
    try:
        return importlib.import_module("agent")
    finally:
        if existing_agent is None:
            sys.modules.pop("agent", None)
        else:
            sys.modules["agent"] = existing_agent


@pytest.mark.parametrize(
    "decision",
    [
        {"action": "unknown_tool", "action_input": {}},
        {
            "action": "query_inventory",
            "action_input": {"warehouse": "Main", "unexpected": True},
        },
        {"action": "final", "action_input": {"purchase_order": None}},
    ],
)
def test_invalid_decisions_do_not_call_tools(agent_module, monkeypatch, decision):
    answers = iter([decision, decision])
    tool_calls = []
    monkeypatch.setattr(agent_module, "ask_json", lambda *_: next(answers))
    monkeypatch.setattr(agent_module, "_log", lambda *_: None)
    registry = dict(agent_module.TOOLS_BY_NAME)
    registry["query_inventory"] = replace(
        registry["query_inventory"],
        handler=lambda **kwargs: tool_calls.append(kwargs),
    )
    monkeypatch.setattr(agent_module, "TOOLS_BY_NAME", registry)

    result = agent_module.run_agent("check stock")

    assert result["status"] == "failed"
    assert "tidak valid setelah 2 percobaan" in result["error"]
    assert tool_calls == []


def test_valid_tool_arguments_are_validated_before_call(agent_module, monkeypatch):
    responses = iter([
        {
            "action": "query_inventory",
            "action_input": {"warehouse": "Main", "low_stock_only": False},
        },
        {"action": "final", "action_input": {"answer": "Selesai."}},
    ])
    tool_calls = []
    monkeypatch.setattr(agent_module, "ask_json", lambda *_: next(responses))
    monkeypatch.setattr(agent_module, "_log", lambda *_: None)
    registry = dict(agent_module.TOOLS_BY_NAME)
    registry["query_inventory"] = replace(
        registry["query_inventory"],
        handler=lambda **kwargs: tool_calls.append(kwargs) or [],
    )
    monkeypatch.setattr(agent_module, "TOOLS_BY_NAME", registry)

    result = agent_module.run_agent("check stock")

    assert result["answer"] == "Selesai."
    assert tool_calls == [{"warehouse": "Main", "low_stock_only": False}]


@pytest.mark.parametrize(
    "model, value",
    [
        (QueryInventoryInput, {"warehouse": "Main", "other": 1}),
        (GetSalesAverageInput, {"sku": "A1", "warehouse": "Main", "days": 0}),
        (
            CalculateRestockInput,
            {
                "avg_daily_sales": 1,
                "lead_time_days": 2,
                "current_stock": -1,
            },
        ),
        (
            CreatePurchaseOrderInput,
            {
                "supplier_name": "Supplier",
                "items": [{"sku": "A1", "name": "Item", "qty": 0}],
            },
        ),
        (
            UpdateStockInput,
            {"sku": "A1", "warehouse": "Main", "new_stock": -1},
        ),
        (FinalActionInput, {"answer": "  "}),
    ],
)
def test_tool_schemas_reject_invalid_values(model, value):
    with pytest.raises(ValidationError):
        model.model_validate(value)


def test_agent_decision_rejects_missing_action_input():
    with pytest.raises(ValidationError):
        AgentDecision.model_validate({"action": "query_inventory"})


def test_tool_documentation_is_generated_from_registry():
    documentation = format_tools_doc()

    for definition in TOOL_REGISTRY:
        assert definition.name in documentation
        assert definition.description in documentation
