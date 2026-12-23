from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


NonEmptyString = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1)
]


class StrictInputModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class QueryInventoryInput(StrictInputModel):
    warehouse: NonEmptyString
    low_stock_only: bool = True


class GetSalesAverageInput(StrictInputModel):
    sku: NonEmptyString
    warehouse: NonEmptyString
    days: int = Field(default=30, ge=1)


class CalculateRestockInput(StrictInputModel):
    avg_daily_sales: float = Field(ge=0)
    lead_time_days: int = Field(ge=1)
    current_stock: int = Field(ge=0)
    safety_factor: float = Field(default=1.5, ge=0)


class PurchaseOrderItem(StrictInputModel):
    sku: NonEmptyString
    name: NonEmptyString
    qty: int = Field(ge=1)


class CreatePurchaseOrderInput(StrictInputModel):
    supplier_name: NonEmptyString
    items: list[PurchaseOrderItem] = Field(min_length=1)


class UpdateStockInput(StrictInputModel):
    sku: NonEmptyString
    warehouse: NonEmptyString
    new_stock: int = Field(ge=0)


class FinalActionInput(StrictInputModel):
    answer: NonEmptyString
    purchase_order: dict | None = None


class AgentDecision(StrictInputModel):
    thought: str = ""
    action: Literal[
        "query_inventory",
        "get_sales_average",
        "calculate_restock",
        "create_purchase_order",
        "update_stock",
        "final",
    ]
    action_input: dict


TOOL_INPUT_MODELS = {
    "query_inventory": QueryInventoryInput,
    "get_sales_average": GetSalesAverageInput,
    "calculate_restock": CalculateRestockInput,
    "create_purchase_order": CreatePurchaseOrderInput,
    "update_stock": UpdateStockInput,
}
