import json
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Callable, Mapping

from pydantic import BaseModel

import tools
from schemas import (
    CalculateRestockInput,
    CreatePurchaseOrderInput,
    GetSalesAverageInput,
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
        name="create_purchase_order",
        description="Buat draf purchase order untuk supplier.",
        input_model=CreatePurchaseOrderInput,
        handler=tools.create_purchase_order,
        read_only=False,
    ),
    ToolDefinition(
        name="update_stock",
        description="Minta persetujuan untuk mengubah stok barang di satu gudang.",
        input_model=UpdateStockInput,
        handler=tools.update_stock,
        read_only=False,
        requires_approval=True,
        approval_details=lambda action_input: tools.get_stock_snapshot(
            action_input["sku"], action_input["warehouse"]
        ),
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
        lines.append(
            f"{index}. {definition.name}: {definition.description}\n"
            f"   Input: {schema}\n"
            f"   Akses data: {access}."
        )
    return "\n".join(lines)
