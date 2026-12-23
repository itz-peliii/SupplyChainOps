from datetime import datetime
from typing import Annotated, Any, Literal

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
    action: NonEmptyString
    action_input: dict[str, Any]


class CustomerOrderItemInput(StrictInputModel):
    sku: NonEmptyString
    warehouse: NonEmptyString
    qty: int = Field(ge=1)


class CustomerOrderStatusInput(StrictInputModel):
    order_id: int = Field(ge=1)


class PurchaseOrderStatusInput(StrictInputModel):
    purchase_order_id: int = Field(ge=1)


class CustomerOrderDraftInput(StrictInputModel):
    customer_name: NonEmptyString
    items: list[CustomerOrderItemInput] = Field(min_length=1)


class PurchaseOrderDraftItemInput(StrictInputModel):
    sku: NonEmptyString
    ordered_qty: int = Field(ge=1)


class PersistentPurchaseOrderInput(StrictInputModel):
    supplier_id: int = Field(ge=1)
    items: list[PurchaseOrderDraftItemInput] = Field(min_length=1)


class CreateCustomerOrderRequest(StrictInputModel):
    customer_name: NonEmptyString
    items: list[CustomerOrderItemInput] = Field(min_length=1)


class CustomerOrderItemResponse(BaseModel):
    id: int
    sku: str
    warehouse: str
    qty: int


class CustomerOrderResponse(BaseModel):
    id: int
    customer_name: str
    status: Literal["draft", "confirmed", "shipped", "cancelled"]
    created_at: datetime
    updated_at: datetime
    items: list[CustomerOrderItemResponse]


class PurchaseOrderLineInput(StrictInputModel):
    sku: NonEmptyString
    ordered_qty: int = Field(ge=1)


class CreatePurchaseOrderRequest(StrictInputModel):
    supplier_id: int = Field(ge=1)
    items: list[PurchaseOrderLineInput] = Field(min_length=1)


class PurchaseOrderItemResponse(BaseModel):
    id: int
    sku: str
    ordered_qty: int
    received_qty: int


class PurchaseOrderResponse(BaseModel):
    id: int
    supplier_id: int
    supplier_name: str | None
    status: Literal[
        "draft", "approved", "ordered", "partially_received", "received",
        "cancelled",
    ]
    created_at: datetime
    updated_at: datetime
    approved_at: datetime | None
    ordered_at: datetime | None
    items: list[PurchaseOrderItemResponse]


class GoodsReceiptItemInput(StrictInputModel):
    purchase_order_item_id: int = Field(ge=1)
    qty: int = Field(ge=1)


class CreateGoodsReceiptRequest(StrictInputModel):
    items: list[GoodsReceiptItemInput] = Field(min_length=1)
    received_at: datetime | None = None


class PostGoodsReceiptRequest(StrictInputModel):
    warehouse: NonEmptyString


class GoodsReceiptItemResponse(BaseModel):
    id: int
    purchase_order_item_id: int
    sku: str
    qty: int


class GoodsReceiptResponse(BaseModel):
    id: int
    purchase_order_id: int
    warehouse: str | None
    status: Literal["draft", "posted", "cancelled"]
    received_at: datetime
    created_at: datetime
    items: list[GoodsReceiptItemResponse]


class PurchaseOrderDetailResponse(PurchaseOrderResponse):
    receipts: list[GoodsReceiptResponse] = Field(default_factory=list)


class AgentRunHistoryResponse(BaseModel):
    run_id: str
    task: str
    status: str
    created_at: datetime
    updated_at: datetime
    trace_step_count: int


class ResourceStatusResponse(BaseModel):
    id: int
    status: str


class InventoryStockUpdateRequest(StrictInputModel):
    sku: NonEmptyString
    warehouse: NonEmptyString
    current_stock: int = Field(ge=0)


class InventoryStockUpdateResponse(BaseModel):
    ok: bool
    sku: str
    warehouse: str
    old_stock: int
    current_stock: int


class InventoryAvailabilityResponse(BaseModel):
    sku: str
    name: str
    warehouse: str
    current_stock: int
    active_reserved_stock: int
    available_stock: int
    min_stock: int
    supplier: str | None


class StockMovementResponse(BaseModel):
    id: int
    sku: str
    warehouse: str
    quantity: int
    movement_type: str
    reason: str
    order_item_id: int | None
    goods_receipt_item_id: int | None
    moved_at: datetime
