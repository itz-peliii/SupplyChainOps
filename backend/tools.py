from datetime import date, timedelta, datetime
from database import SessionLocal
import models


class StockNotFoundError(LookupError):
    pass


class StockConflictError(RuntimeError):
    pass


def query_inventory(warehouse: str, low_stock_only: bool = True):
    """Ambil data stok di satu gudang. Kalau low_stock_only=True,
    hanya barang yang stoknya di bawah minimum."""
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
    return {
        "po_number": "PO-" + datetime.now().strftime("%Y%m%d-%H%M%S"),
        "supplier": supplier_name,
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "items": items,
        "total_qty": sum(i.get("qty", 0) for i in items),
        "status": "DRAFT",
    }


def get_stock_snapshot(sku: str, warehouse: str):
    db = SessionLocal()
    try:
        product = db.query(models.Product).filter(models.Product.sku == sku).first()
        if not product:
            raise StockNotFoundError(f"Produk {sku} tidak ditemukan.")
        inventory = (
            db.query(models.Inventory)
            .filter(
                models.Inventory.product_id == product.id,
                models.Inventory.warehouse == warehouse,
            )
            .first()
        )
        if not inventory:
            raise StockNotFoundError(
                f"Stok {sku} di gudang {warehouse} tidak ditemukan."
            )
        return {
            "sku": sku,
            "warehouse": warehouse,
            "current_stock": inventory.current_stock,
        }
    finally:
        db.close()


def update_stock(
    sku: str,
    warehouse: str,
    new_stock: int,
    expected_current_stock: int,
):
    """Apply an approved update only if the stock still matches its snapshot."""
    db = SessionLocal()
    try:
        product = db.query(models.Product).filter(models.Product.sku == sku).first()
        if not product:
            raise StockNotFoundError(f"Produk {sku} tidak ditemukan.")

        updated = (
            db.query(models.Inventory)
            .filter(
                models.Inventory.product_id == product.id,
                models.Inventory.warehouse == warehouse,
                models.Inventory.current_stock == expected_current_stock,
            )
            .update(
                {models.Inventory.current_stock: new_stock},
                synchronize_session=False,
            )
        )
        if updated != 1:
            db.rollback()
            inventory = (
                db.query(models.Inventory)
                .filter(
                    models.Inventory.product_id == product.id,
                    models.Inventory.warehouse == warehouse,
                )
                .first()
            )
            if not inventory:
                raise StockNotFoundError(
                    f"Stok {sku} di gudang {warehouse} tidak ditemukan."
                )
            raise StockConflictError(
                f"Stok berubah dari {expected_current_stock} menjadi "
                f"{inventory.current_stock} sebelum persetujuan dieksekusi."
            )

        db.commit()
        return {
            "sku": sku,
            "warehouse": warehouse,
            "old_stock": expected_current_stock,
            "new_stock": new_stock,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
