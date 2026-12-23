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
