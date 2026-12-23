from datetime import date, timedelta, datetime
from database import SessionLocal
import models
from schemas import (
    CalculateRestockInput,
    CreatePurchaseOrderInput,
    GetSalesAverageInput,
    QueryInventoryInput,
    UpdateStockInput,
)


def query_inventory(warehouse: str, low_stock_only: bool = True):
    """Ambil data stok di satu gudang. Kalau low_stock_only=True,
    hanya barang yang stoknya di bawah minimum."""
    validated = QueryInventoryInput.model_validate({
        "warehouse": warehouse,
        "low_stock_only": low_stock_only,
    })
    warehouse = validated.warehouse
    low_stock_only = validated.low_stock_only

    db = SessionLocal()
    try:
        q = (db.query(models.Inventory, models.Product, models.Supplier)
             .join(models.Product, models.Inventory.product_id == models.Product.id)
             .join(models.Supplier, models.Product.supplier_id == models.Supplier.id)
             .filter(models.Inventory.warehouse == warehouse))
        if low_stock_only:
            q = q.filter(models.Inventory.current_stock < models.Inventory.min_stock)

        return [
            {
                "sku": prod.sku,
                "name": prod.name,
                "warehouse": inv.warehouse,
                "current_stock": inv.current_stock,
                "min_stock": inv.min_stock,
                "supplier": sup.name,
                "lead_time_days": sup.lead_time_days,
            }
            for inv, prod, sup in q.all()
        ]
    finally:
        db.close()


def get_sales_average(sku: str, warehouse: str, days: int = 30):
    """Hitung rata-rata penjualan harian suatu barang dalam N hari terakhir."""
    validated = GetSalesAverageInput.model_validate({
        "sku": sku,
        "warehouse": warehouse,
        "days": days,
    })
    sku = validated.sku
    warehouse = validated.warehouse
    days = validated.days

    db = SessionLocal()
    try:
        product = db.query(models.Product).filter(models.Product.sku == sku).first()
        if not product:
            return {"error": f"Produk {sku} tidak ditemukan"}

        since = date.today() - timedelta(days=days)
        sales = (db.query(models.Sale)
                 .filter(models.Sale.product_id == product.id,
                         models.Sale.warehouse == warehouse,
                         models.Sale.sold_at >= since)
                 .all())
        total = sum(s.qty for s in sales)
        return {
            "sku": sku,
            "warehouse": warehouse,
            "days": days,
            "total_sold": total,
            "avg_daily_sales": round(total / days, 2),
        }
    finally:
        db.close()


def calculate_restock(avg_daily_sales: float, lead_time_days: int,
                      current_stock: int, safety_factor: float = 1.5):
    """Hitung parameter restock secara matematis (deterministik, bukan tebakan LLM)."""
    validated = CalculateRestockInput.model_validate({
        "avg_daily_sales": avg_daily_sales,
        "lead_time_days": lead_time_days,
        "current_stock": current_stock,
        "safety_factor": safety_factor,
    })
    avg_daily_sales = validated.avg_daily_sales
    lead_time_days = validated.lead_time_days
    current_stock = validated.current_stock
    safety_factor = validated.safety_factor

    safety_stock = round(avg_daily_sales * safety_factor)
    reorder_point = round(avg_daily_sales * lead_time_days + safety_stock)
    qty_to_order = max(0, reorder_point - current_stock)
    return {
        "safety_stock": safety_stock,
        "reorder_point": reorder_point,
        "qty_to_order": qty_to_order,
    }


def create_purchase_order(supplier_name: str, items: list):
    """Susun draf Purchase Order. items = [{'sku','name','qty'}, ...]"""
    validated = CreatePurchaseOrderInput.model_validate({
        "supplier_name": supplier_name,
        "items": items,
    })
    supplier_name = validated.supplier_name
    items = [item.model_dump() for item in validated.items]

    return {
        "po_number": "PO-" + datetime.now().strftime("%Y%m%d-%H%M%S"),
        "supplier": supplier_name,
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "items": items,
        "total_qty": sum(i.get("qty", 0) for i in items),
        "status": "DRAFT",
    }

def update_stock(sku: str, warehouse: str, new_stock: int):
    """Ubah jumlah stok suatu barang di satu gudang."""
    validated = UpdateStockInput.model_validate({
        "sku": sku,
        "warehouse": warehouse,
        "new_stock": new_stock,
    })
    sku = validated.sku
    warehouse = validated.warehouse
    new_stock = validated.new_stock

    db = SessionLocal()
    try:
        product = db.query(models.Product).filter(models.Product.sku == sku).first()
        if not product:
            return {"error": f"Produk {sku} tidak ditemukan"}
        inv = (db.query(models.Inventory)
               .filter(models.Inventory.product_id == product.id,
                       models.Inventory.warehouse == warehouse).first())
        if not inv:
            return {"error": f"Stok {sku} di {warehouse} tidak ditemukan"}
        old = inv.current_stock
        inv.current_stock = new_stock
        db.commit()
        return {"sku": sku, "warehouse": warehouse, "old_stock": old, "new_stock": new_stock}
    finally:
        db.close()