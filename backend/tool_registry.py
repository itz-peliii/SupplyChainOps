import json
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Callable, Mapping

from pydantic import BaseModel

import tools
from schemas import (
    CalculateRestockInput,
    CustomerOrderDraftInput,
    CustomerOrderStatusInput,
    GetSalesAverageInput,
    PersistentPurchaseOrderInput,
    PurchaseOrderStatusInput,
    QueryInventoryInput,
    UpdateStockInput,
)


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    input_model: type[BaseModel]
    handler: Callable[..., Any]
    read_only: bool
    requires_approval: bool = False
    approval_details: Callable[[Mapping[str, Any]], dict] | None = None
    approval_arguments: (
        Callable[[Mapping[str, Any], Mapping[str, Any]], dict[str, Any]] | None
    ) = None


def _customer_order_approval(action_input: Mapping[str, Any]) -> dict:
    return {
        "customer_name": action_input["customer_name"],
        "items": action_input["items"],
        "total_qty": sum(item["qty"] for item in action_input["items"]),
    }


def _purchase_order_approval(action_input: Mapping[str, Any]) -> dict:
    return {
        "supplier_id": action_input["supplier_id"],
        "items": action_input["items"],
        "total_ordered_qty": sum(
            item["ordered_qty"] for item in action_input["items"]
        ),
    }


def _stock_approval(action_input: Mapping[str, Any]) -> dict:
    snapshot = tools.get_stock_snapshot(
        action_input["sku"], action_input["warehouse"]
    )
    if action_input["new_stock"] < snapshot["active_reserved_stock"]:
        raise tools.StockConflictError(
            "Stok yang diminta lebih kecil daripada reservasi aktif."
        )
    return {
        **snapshot,
        "old_stock": snapshot["current_stock"],
        "new_stock": action_input["new_stock"],
    }


def _stock_approval_arguments(
    action_input: Mapping[str, Any],
    approval_details: Mapping[str, Any],
) -> dict[str, Any]:
    return {
        **action_input,
        "expected_current_stock": approval_details["old_stock"],
    }


TOOL_REGISTRY = (
    ToolDefinition(
        name="query_inventory",
        description="Ambil data stok di satu gudang.",
        input_model=QueryInventoryInput,
        handler=tools.query_inventory,
        read_only=True,
    ),
    ToolDefinition(
        name="get_sales_average",
        description="Hitung rata-rata penjualan harian suatu barang.",
        input_model=GetSalesAverageInput,
        handler=tools.get_sales_average,
        read_only=True,
    ),
    ToolDefinition(
        name="calculate_restock",
        description="Hitung safety stock, reorder point, dan jumlah pemesanan.",
        input_model=CalculateRestockInput,
        handler=tools.calculate_restock,
        read_only=True,
    ),
    ToolDefinition(
        name="get_customer_order_status",
        description="Baca status dan item pada order pelanggan.",
        input_model=CustomerOrderStatusInput,
        handler=tools.get_customer_order_status,
        read_only=True,
    ),
    ToolDefinition(
        name="get_purchase_order_status",
        description="Baca status serta jumlah dipesan dan diterima pada PO.",
        input_model=PurchaseOrderStatusInput,
        handler=tools.get_purchase_order_status,
        read_only=True,
    ),
    ToolDefinition(
        name="create_customer_order",
        description="Ajukan pembuatan draft order pelanggan; menunggu approval.",
        input_model=CustomerOrderDraftInput,
        handler=tools.create_customer_order_draft,
        read_only=False,
        requires_approval=True,
        approval_details=_customer_order_approval,
    ),
    ToolDefinition(
        name="create_purchase_order",
        description="Ajukan pembuatan draft PO persisten; menunggu approval.",
        input_model=PersistentPurchaseOrderInput,
        handler=tools.create_purchase_order_draft,
        read_only=False,
        requires_approval=True,
        approval_details=_purchase_order_approval,
    ),
    ToolDefinition(
        name="update_stock",
        description="Minta persetujuan untuk mengubah stok barang di satu gudang.",
        input_model=UpdateStockInput,
        handler=tools.update_stock,
        read_only=False,
        requires_approval=True,
        approval_details=_stock_approval,
        approval_arguments=_stock_approval_arguments,
    ),
)

TOOLS_BY_NAME = MappingProxyType({
    definition.name: definition for definition in TOOL_REGISTRY
})


def format_tools_doc() -> str:
    """Bangun dokumentasi prompt langsung dari kontrak registry."""
    lines = []
    for index, definition in enumerate(TOOL_REGISTRY, start=1):
        schema = json.dumps(
            definition.input_model.model_json_schema(),
            ensure_ascii=False,
            separators=(",", ":"),
        )
        access = "hanya membaca data" if definition.read_only else "mengubah data"
        approval = (
            "aksi menunggu persetujuan pengguna"
            if definition.requires_approval
            else "tanpa approval"
        )
        lines.append(
            f"{index}. {definition.name}: {definition.description}\n"
            f"   Input: {schema}\n"
            f"   Akses data: {access}; {approval}."
        )
    return "\n".join(lines)
