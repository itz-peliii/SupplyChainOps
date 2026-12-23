from datetime import date, timedelta, datetime
from sqlalchemy import func

from database import SessionLocal
import models
import order_service


class StockNotFoundError(LookupError):
    pass


class StockConflictError(RuntimeError):
    pass


def query_inventory(warehouse: str, low_stock_only: bool = True):
    """Ambil data stok di satu gudang. Kalau low_stock_only=True,
    hanya barang yang stoknya di bawah minimum."""
    db = SessionLocal()
    try:
        active_reservations = (
            db.query(
                models.InventoryReservation.inventory_id.label("inventory_id"),
                func.sum(models.InventoryReservation.qty).label("reserved_qty"),
            )
            .filter(models.InventoryReservation.status == "active")
            .group_by(models.InventoryReservation.inventory_id)
            .subquery()
        )
        q = (
            db.query(
                models.Inventory,
                models.Product,
                models.Supplier,
                func.coalesce(active_reservations.c.reserved_qty, 0),
            )
            .join(
                models.Product,
                models.Inventory.product_id == models.Product.id,
            )
            .outerjoin(
                models.Supplier,
                models.Product.supplier_id == models.Supplier.id,
            )
            .outerjoin(
                active_reservations,
                active_reservations.c.inventory_id == models.Inventory.id,
            )
            .filter(models.Inventory.warehouse == warehouse)
        )
        if low_stock_only:
            q = q.filter(models.Inventory.current_stock < models.Inventory.min_stock)

        return [
            {
                "sku": prod.sku,
                "name": prod.name,
                "warehouse": inv.warehouse,
                "current_stock": inv.current_stock,
                "active_reserved_stock": int(reserved_qty),
                "available_stock": inv.current_stock - int(reserved_qty),
                "min_stock": inv.min_stock,
                "supplier": sup.name if sup else None,
                "supplier_id": sup.id if sup else None,
                "lead_time_days": sup.lead_time_days if sup else None,
            }
            for inv, prod, sup, reserved_qty in q.all()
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


def create_customer_order_draft(customer_name: str, items: list[dict]):
    order_id = order_service.create_customer_order(
        customer_name,
        items,
        session_factory=SessionLocal,
    )
    return {"order_id": order_id, "status": "draft"}


def create_purchase_order_draft(supplier_id: int, items: list[dict]):
    purchase_order_id = order_service.create_purchase_order(
        supplier_id,
        items,
        session_factory=SessionLocal,
    )
    return {"purchase_order_id": purchase_order_id, "status": "draft"}


def get_customer_order_status(order_id: int):
    db = SessionLocal()
    try:
        order = db.get(models.CustomerOrder, order_id)
        if order is None:
            return {"error": f"Customer order {order_id} tidak ditemukan."}
        items = []
        for item in sorted(order.items, key=lambda row: row.id):
            reserved_qty = (
                db.query(
                    func.coalesce(
                        func.sum(models.InventoryReservation.qty), 0
                    )
                )
                .filter(
                    models.InventoryReservation.order_item_id == item.id,
                    models.InventoryReservation.status == "active",
                )
                .scalar()
            )
            items.append({
                "sku": item.sku,
                "warehouse": item.warehouse,
                "qty": item.qty,
                "active_reserved_qty": int(reserved_qty),
            })
        return {
            "order_id": order.id,
            "customer_name": order.customer_name,
            "status": order.status,
            "items": items,
        }
    finally:
        db.close()


def get_purchase_order_status(purchase_order_id: int):
    db = SessionLocal()
    try:
        purchase_order = db.get(models.PurchaseOrder, purchase_order_id)
        if purchase_order is None:
            return {
                "error": f"Purchase order {purchase_order_id} tidak ditemukan."
            }
        return {
            "purchase_order_id": purchase_order.id,
            "supplier_id": purchase_order.supplier_id,
            "status": purchase_order.status,
            "items": [
                {
                    "sku": item.sku,
                    "ordered_qty": item.ordered_qty,
                    "received_qty": item.received_qty,
                }
                for item in sorted(
                    purchase_order.items, key=lambda row: row.id
                )
            ],
        }
    finally:
        db.close()


def get_stock_snapshot(sku: str, warehouse: str):
    db = SessionLocal()
    try:
        product = db.query(models.Product).filter(models.Product.sku == sku).first()
        if not product:
            raise StockNotFoundError(f"Produk {sku} tidak ditemukan.")
        inventories = (
            db.query(models.Inventory)
            .filter(
                models.Inventory.product_id == product.id,
                models.Inventory.warehouse == warehouse,
            )
            .order_by(models.Inventory.id)
            .all()
        )
        if not inventories:
            raise StockNotFoundError(
                f"Stok {sku} di gudang {warehouse} tidak ditemukan."
            )
        if len(inventories) > 1:
            raise StockConflictError(
                f"Target inventory untuk {sku} di gudang {warehouse} ambigu."
            )
        inventory = inventories[0]
        reserved_qty = (
            db.query(func.coalesce(func.sum(models.InventoryReservation.qty), 0))
            .filter(
                models.InventoryReservation.inventory_id == inventory.id,
                models.InventoryReservation.status == "active",
            )
            .scalar()
        )
        return {
            "sku": sku,
            "warehouse": warehouse,
            "current_stock": inventory.current_stock,
            "active_reserved_stock": int(reserved_qty),
            "available_stock": inventory.current_stock - int(reserved_qty),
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
    try:
        return order_service.set_inventory_stock(
            sku,
            warehouse,
            new_stock,
            session_factory=SessionLocal,
            expected_current_stock=expected_current_stock,
        )
    except order_service.RecordNotFoundError as exc:
        raise StockNotFoundError(str(exc)) from exc
    except (
        order_service.InventoryConflictError,
        order_service.InventoryAmbiguityError,
        order_service.InventoryInvariantError,
        order_service.InsufficientStockError,
    ) as exc:
        raise StockConflictError(str(exc)) from exc
