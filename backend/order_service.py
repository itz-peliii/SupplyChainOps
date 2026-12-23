from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
from typing import Callable

from sqlalchemy import func, update
from sqlalchemy.orm import Session

from database import SessionLocal
import models


SessionFactory = Callable[[], Session]


class OrderServiceError(ValueError):
    pass


class RecordNotFoundError(OrderServiceError):
    pass


class InvalidTransitionError(OrderServiceError):
    pass


class InventoryNotFoundError(RecordNotFoundError):
    pass


class InventoryAmbiguityError(OrderServiceError):
    pass


class InventoryConflictError(OrderServiceError):
    pass


class InsufficientStockError(OrderServiceError):
    pass


class InventoryInvariantError(OrderServiceError):
    pass


class OverReceiptError(OrderServiceError):
    pass


class DuplicateReceiptError(InvalidTransitionError):
    pass


def create_customer_order(
    customer_name: str,
    items: Sequence[Mapping],
    session_factory: SessionFactory | None = None,
) -> int:
    customer_name = _required_text(customer_name, "customer_name")
    lines = _order_lines(items)

    def create(session: Session) -> int:
        order = models.CustomerOrder(customer_name=customer_name, status="draft")
        session.add(order)
        session.flush()
        for line in lines:
            product = _product_by_sku(session, line["sku"])
            session.add(models.CustomerOrderItem(
                order_id=order.id,
                product_id=product.id,
                sku=product.sku,
                warehouse=line["warehouse"],
                qty=line["qty"],
            ))
        session.flush()
        return order.id

    return _transaction(create, session_factory)


def confirm_customer_order(
    order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    order_id = _positive_int(order_id, "order_id")

    def confirm(session: Session) -> None:
        order = _customer_order(session, order_id)
        if order.status != "draft":
            raise InvalidTransitionError(
                f"Order {order_id} berstatus {order.status}; hanya draft "
                "yang dapat dikonfirmasi."
            )
        items = _customer_order_items(session, order_id)
        if not items:
            raise OrderServiceError("Order tanpa item tidak dapat dikonfirmasi.")

        inventory_by_item = {}
        inventory_by_id = {}
        required_by_inventory = defaultdict(int)
        for item in items:
            inventory = _unique_inventory(
                session, item.product_id, item.warehouse
            )
            inventory_by_item[item.id] = inventory.id
            inventory_by_id[inventory.id] = inventory
            required_by_inventory[inventory.id] += item.qty

        for inventory_id in sorted(inventory_by_id):
            inventory_by_id[inventory_id] = _lock_inventory(
                session, inventory_by_id[inventory_id]
            )

        for inventory_id, required_qty in required_by_inventory.items():
            inventory = inventory_by_id[inventory_id]
            if inventory.current_stock < 0:
                raise InventoryInvariantError(
                    f"Stok fisik inventory {inventory_id} bernilai negatif."
                )
            active_reserved = _active_reserved_qty(session, inventory_id)
            available = inventory.current_stock - active_reserved
            if required_qty > available:
                raise InsufficientStockError(
                    f"Stok tersedia tidak cukup untuk inventory {inventory_id}: "
                    f"dibutuhkan {required_qty}, tersedia {available}."
                )

        now = _utcnow()
        result = session.execute(
            update(models.CustomerOrder)
            .where(
                models.CustomerOrder.id == order_id,
                models.CustomerOrder.status == "draft",
            )
            .values(status="confirmed", updated_at=now)
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Order {order_id} tidak lagi berstatus draft."
            )
        for item in items:
            session.add(models.InventoryReservation(
                order_item_id=item.id,
                inventory_id=inventory_by_item[item.id],
                qty=item.qty,
                status="active",
                created_at=now,
                updated_at=now,
            ))
        session.flush()

    _transaction(confirm, session_factory)


def ship_customer_order(
    order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    order_id = _positive_int(order_id, "order_id")

    def ship(session: Session) -> None:
        order = _customer_order(session, order_id)
        if order.status != "confirmed":
            raise InvalidTransitionError(
                f"Order {order_id} berstatus {order.status}; hanya confirmed "
                "yang dapat dikirim."
            )
        items = _customer_order_items(session, order_id)
        if not items:
            raise InventoryInvariantError(
                f"Order {order_id} berstatus confirmed tanpa item."
            )

        item_ids = [item.id for item in items]
        reservations = (
            session.query(models.InventoryReservation)
            .filter(
                models.InventoryReservation.order_item_id.in_(item_ids),
                models.InventoryReservation.status == "active",
            )
            .order_by(models.InventoryReservation.id)
            .all()
        )
        reservations_by_item = defaultdict(list)
        for reservation in reservations:
            reservations_by_item[reservation.order_item_id].append(reservation)

        inventory_by_item = {}
        inventory_by_id = {}
        required_by_inventory = defaultdict(int)
        for item in items:
            item_reservations = reservations_by_item[item.id]
            reserved_qty = sum(row.qty for row in item_reservations)
            if reserved_qty != item.qty:
                raise InventoryInvariantError(
                    f"Reservasi aktif order item {item.id} berjumlah "
                    f"{reserved_qty}, seharusnya {item.qty}."
                )
            inventory = _unique_inventory(
                session, item.product_id, item.warehouse
            )
            if any(row.inventory_id != inventory.id for row in item_reservations):
                raise InventoryAmbiguityError(
                    f"Reservasi order item {item.id} tidak menunjuk ke baris "
                    "inventory yang cocok."
                )
            inventory_by_item[item.id] = inventory.id
            inventory_by_id[inventory.id] = inventory
            required_by_inventory[inventory.id] += item.qty

        for inventory_id in sorted(inventory_by_id):
            inventory_by_id[inventory_id] = _lock_inventory(
                session, inventory_by_id[inventory_id]
            )
            if (
                inventory_by_id[inventory_id].current_stock
                < required_by_inventory[inventory_id]
            ):
                raise InsufficientStockError(
                    f"Stok fisik inventory {inventory_id} tidak cukup untuk "
                    "mengirim order yang sudah dikonfirmasi."
                )

        now = _utcnow()
        result = session.execute(
            update(models.CustomerOrder)
            .where(
                models.CustomerOrder.id == order_id,
                models.CustomerOrder.status == "confirmed",
            )
            .values(status="shipped", updated_at=now)
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Order {order_id} tidak lagi berstatus confirmed."
            )

        for inventory_id, qty in required_by_inventory.items():
            result = session.execute(
                update(models.Inventory)
                .where(
                    models.Inventory.id == inventory_id,
                    models.Inventory.current_stock >= qty,
                )
                .values(
                    current_stock=models.Inventory.current_stock - qty
                )
            )
            if result.rowcount != 1:
                raise InsufficientStockError(
                    f"Stok fisik inventory {inventory_id} berubah atau tidak "
                    "cukup saat pengiriman."
                )

        for item in items:
            for reservation in reservations_by_item[item.id]:
                reservation.status = "consumed"
                reservation.updated_at = now
            session.add(models.StockMovement(
                inventory_id=inventory_by_item[item.id],
                quantity=-item.qty,
                movement_type="order_shipment",
                reason=f"Shipment for customer order {order_id}",
                order_item_id=item.id,
                moved_at=now,
            ))
        session.flush()

    _transaction(ship, session_factory)


def cancel_customer_order(
    order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    order_id = _positive_int(order_id, "order_id")

    def cancel(session: Session) -> None:
        order = _customer_order(session, order_id)
        if order.status not in {"draft", "confirmed"}:
            raise InvalidTransitionError(
                f"Order {order_id} berstatus {order.status}; order ini tidak "
                "dapat dibatalkan."
            )
        items = _customer_order_items(session, order_id)
        item_ids = [item.id for item in items]
        reservations = (
            session.query(models.InventoryReservation)
            .filter(
                models.InventoryReservation.order_item_id.in_(item_ids),
                models.InventoryReservation.status == "active",
            )
            .order_by(models.InventoryReservation.id)
            .all()
        ) if item_ids else []
        reservations_by_item = defaultdict(list)
        for reservation in reservations:
            reservations_by_item[reservation.order_item_id].append(reservation)

        if order.status == "confirmed":
            for item in items:
                reserved_qty = sum(
                    row.qty for row in reservations_by_item[item.id]
                )
                if reserved_qty != item.qty:
                    raise InventoryInvariantError(
                        f"Reservasi aktif order item {item.id} berjumlah "
                        f"{reserved_qty}, seharusnya {item.qty}."
                    )
        elif reservations:
            raise InventoryInvariantError(
                f"Order draft {order_id} memiliki reservasi aktif."
            )

        now = _utcnow()
        result = session.execute(
            update(models.CustomerOrder)
            .where(
                models.CustomerOrder.id == order_id,
                models.CustomerOrder.status == order.status,
            )
            .values(status="cancelled", updated_at=now)
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Order {order_id} berubah status selama pembatalan."
            )
        for reservation in reservations:
            reservation.status = "released"
            reservation.updated_at = now
        session.flush()

    _transaction(cancel, session_factory)


def set_inventory_stock(
    sku: str,
    warehouse: str,
    new_stock: int,
    session_factory: SessionFactory | None = None,
    expected_current_stock: int | None = None,
) -> dict:
    sku = _required_text(sku, "sku")
    warehouse = _required_text(warehouse, "warehouse")
    new_stock = _nonnegative_int(new_stock, "new_stock")
    if expected_current_stock is not None:
        expected_current_stock = _nonnegative_int(
            expected_current_stock, "expected_current_stock"
        )

    def adjust(session: Session) -> dict:
        product = _product_by_sku(session, sku)
        inventory = _unique_inventory(session, product.id, warehouse)
        inventory = _lock_inventory(session, inventory)
        old_stock = inventory.current_stock
        if old_stock < 0:
            raise InventoryInvariantError(
                f"Stok fisik inventory {inventory.id} bernilai negatif."
            )
        if (
            expected_current_stock is not None
            and old_stock != expected_current_stock
        ):
            raise InventoryConflictError(
                f"Stok berubah dari {expected_current_stock} menjadi "
                f"{old_stock} sebelum persetujuan dieksekusi."
            )
        reserved_qty = _active_reserved_qty(session, inventory.id)
        if new_stock < reserved_qty:
            raise InsufficientStockError(
                f"Stok baru {new_stock} lebih kecil daripada reservasi aktif "
                f"{reserved_qty} untuk SKU {sku} di gudang {warehouse}."
            )

        result = session.execute(
            update(models.Inventory)
            .where(
                models.Inventory.id == inventory.id,
                models.Inventory.current_stock == old_stock,
            )
            .values(current_stock=new_stock)
        )
        if result.rowcount != 1:
            raise InventoryInvariantError(
                f"Stok inventory {inventory.id} berubah selama penyesuaian."
            )

        delta = new_stock - old_stock
        if delta:
            session.add(models.StockMovement(
                inventory_id=inventory.id,
                quantity=delta,
                movement_type="manual_adjustment",
                reason=f"Manual stock adjustment from {old_stock} to {new_stock}",
                moved_at=_utcnow(),
            ))
        session.flush()
        return {
            "sku": product.sku,
            "warehouse": inventory.warehouse,
            "old_stock": old_stock,
            "new_stock": new_stock,
        }

    return _transaction(adjust, session_factory)


def create_purchase_order(
    supplier_id: int,
    items: Sequence[Mapping],
    session_factory: SessionFactory | None = None,
) -> int:
    supplier_id = _positive_int(supplier_id, "supplier_id")
    lines = _purchase_order_lines(items)

    def create(session: Session) -> int:
        if session.get(models.Supplier, supplier_id) is None:
            raise RecordNotFoundError(f"Supplier {supplier_id} tidak ditemukan.")
        purchase_order = models.PurchaseOrder(
            supplier_id=supplier_id,
            status="draft",
        )
        session.add(purchase_order)
        session.flush()
        for line in lines:
            product = _product_by_sku(session, line["sku"])
            session.add(models.PurchaseOrderItem(
                purchase_order_id=purchase_order.id,
                product_id=product.id,
                sku=product.sku,
                ordered_qty=line["ordered_qty"],
                received_qty=0,
            ))
        session.flush()
        return purchase_order.id

    return _transaction(create, session_factory)


def approve_purchase_order(
    purchase_order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    _transition_purchase_order(
        purchase_order_id, "draft", "approved", session_factory
    )


def place_purchase_order(
    purchase_order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    _transition_purchase_order(
        purchase_order_id, "approved", "ordered", session_factory
    )


def cancel_purchase_order(
    purchase_order_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    purchase_order_id = _positive_int(purchase_order_id, "purchase_order_id")

    def cancel(session: Session) -> None:
        purchase_order = _purchase_order(session, purchase_order_id)
        if purchase_order.status not in {
            "draft", "approved", "ordered", "partially_received"
        }:
            raise InvalidTransitionError(
                f"Purchase order {purchase_order_id} berstatus "
                f"{purchase_order.status}; tidak dapat dibatalkan."
            )
        result = session.execute(
            update(models.PurchaseOrder)
            .where(
                models.PurchaseOrder.id == purchase_order_id,
                models.PurchaseOrder.status == purchase_order.status,
            )
            .values(status="cancelled", updated_at=_utcnow())
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Purchase order {purchase_order_id} berubah status selama "
                "pembatalan."
            )
        session.flush()

    _transaction(cancel, session_factory)


def create_goods_receipt(
    purchase_order_id: int,
    items: Sequence[Mapping],
    received_at: datetime | None = None,
    session_factory: SessionFactory | None = None,
) -> int:
    purchase_order_id = _positive_int(purchase_order_id, "purchase_order_id")
    lines = _receipt_lines(items)
    if received_at is not None and not isinstance(received_at, datetime):
        raise OrderServiceError("received_at harus berupa datetime.")

    def create(session: Session) -> int:
        purchase_order = _purchase_order(session, purchase_order_id)
        _ensure_receivable_purchase_order(purchase_order)
        items_by_id = {
            item.id: item
            for item in _purchase_order_items(session, purchase_order_id)
        }
        for line in lines:
            purchase_order_item = items_by_id.get(
                line["purchase_order_item_id"]
            )
            if purchase_order_item is None:
                raise RecordNotFoundError(
                    f"Purchase order item {line['purchase_order_item_id']} "
                    f"tidak ditemukan pada PO {purchase_order_id}."
                )
            if (
                purchase_order_item.received_qty + line["qty"]
                > purchase_order_item.ordered_qty
            ):
                raise OverReceiptError(
                    f"Penerimaan melebihi jumlah dipesan untuk PO item "
                    f"{purchase_order_item.id}."
                )

        receipt = models.GoodsReceipt(
            purchase_order_id=purchase_order_id,
            status="draft",
            received_at=received_at or _utcnow(),
        )
        session.add(receipt)
        session.flush()
        for line in lines:
            session.add(models.GoodsReceiptItem(
                goods_receipt_id=receipt.id,
                purchase_order_item_id=line["purchase_order_item_id"],
                qty=line["qty"],
            ))
        session.flush()
        return receipt.id

    return _transaction(create, session_factory)


def post_goods_receipt(
    goods_receipt_id: int,
    warehouse: str,
    session_factory: SessionFactory | None = None,
) -> None:
    goods_receipt_id = _positive_int(goods_receipt_id, "goods_receipt_id")
    warehouse = _required_text(warehouse, "warehouse")

    def post(session: Session) -> None:
        receipt = session.get(models.GoodsReceipt, goods_receipt_id)
        if receipt is None:
            raise RecordNotFoundError(
                f"Goods receipt {goods_receipt_id} tidak ditemukan."
            )
        if receipt.status != "draft":
            if receipt.status == "posted":
                raise DuplicateReceiptError(
                    f"Goods receipt {goods_receipt_id} sudah diposting."
                )
            raise InvalidTransitionError(
                f"Goods receipt {goods_receipt_id} berstatus {receipt.status}; "
                "hanya draft yang dapat diposting."
            )

        purchase_order = _purchase_order(session, receipt.purchase_order_id)
        _ensure_receivable_purchase_order(purchase_order)
        receipt_items = (
            session.query(models.GoodsReceiptItem)
            .filter(models.GoodsReceiptItem.goods_receipt_id == receipt.id)
            .order_by(models.GoodsReceiptItem.id)
            .all()
        )
        if not receipt_items:
            raise OrderServiceError(
                f"Goods receipt {receipt.id} tidak memiliki item."
            )

        po_items = {
            item.id: item
            for item in _purchase_order_items(session, purchase_order.id)
        }
        inventory_by_receipt_item = {}
        inventory_by_id = {}
        qty_by_inventory = defaultdict(int)
        for receipt_item in receipt_items:
            po_item = po_items.get(receipt_item.purchase_order_item_id)
            if po_item is None:
                raise InventoryInvariantError(
                    f"Goods receipt item {receipt_item.id} menunjuk ke PO item "
                    f"di luar PO {purchase_order.id}."
                )
            if po_item.received_qty + receipt_item.qty > po_item.ordered_qty:
                raise OverReceiptError(
                    f"Penerimaan melebihi jumlah dipesan untuk PO item "
                    f"{po_item.id}."
                )
            inventory = _unique_inventory(
                session, po_item.product_id, warehouse
            )
            inventory_by_receipt_item[receipt_item.id] = inventory.id
            inventory_by_id[inventory.id] = inventory
            qty_by_inventory[inventory.id] += receipt_item.qty

        for inventory_id in sorted(inventory_by_id):
            inventory_by_id[inventory_id] = _lock_inventory(
                session, inventory_by_id[inventory_id]
            )
            if inventory_by_id[inventory_id].current_stock < 0:
                raise InventoryInvariantError(
                    f"Stok fisik inventory {inventory_id} bernilai negatif."
                )

        result = session.execute(
            update(models.GoodsReceipt)
            .where(
                models.GoodsReceipt.id == receipt.id,
                models.GoodsReceipt.status == "draft",
            )
            .values(status="posted")
        )
        if result.rowcount != 1:
            raise DuplicateReceiptError(
                f"Goods receipt {receipt.id} sudah diposting atau berubah status."
            )

        now = _utcnow()
        for receipt_item in receipt_items:
            po_item = po_items[receipt_item.purchase_order_item_id]
            result = session.execute(
                update(models.PurchaseOrderItem)
                .where(
                    models.PurchaseOrderItem.id == po_item.id,
                    models.PurchaseOrderItem.received_qty
                    + receipt_item.qty
                    <= models.PurchaseOrderItem.ordered_qty,
                )
                .values(
                    received_qty=(
                        models.PurchaseOrderItem.received_qty
                        + receipt_item.qty
                    ),
                    updated_at=now,
                )
            )
            if result.rowcount != 1:
                raise OverReceiptError(
                    f"Jumlah diterima untuk PO item {po_item.id} berubah "
                    "atau sudah mencapai jumlah pesanan."
                )

        for inventory_id, qty in qty_by_inventory.items():
            result = session.execute(
                update(models.Inventory)
                .where(
                    models.Inventory.id == inventory_id,
                    models.Inventory.current_stock >= 0,
                )
                .values(
                    current_stock=models.Inventory.current_stock + qty
                )
            )
            if result.rowcount != 1:
                raise InventoryInvariantError(
                    f"Inventory {inventory_id} berubah atau tidak tersedia."
                )

        for receipt_item in receipt_items:
            session.add(models.StockMovement(
                inventory_id=inventory_by_receipt_item[receipt_item.id],
                quantity=receipt_item.qty,
                movement_type="purchase_receipt",
                reason=f"Goods receipt {receipt.id}",
                goods_receipt_item_id=receipt_item.id,
                moved_at=now,
            ))

        current_po_items = _purchase_order_items(session, purchase_order.id)
        all_received = all(
            item.received_qty >= item.ordered_qty for item in current_po_items
        )
        purchase_order.status = "received" if all_received else "partially_received"
        purchase_order.updated_at = now
        session.flush()

    _transaction(post, session_factory)


def cancel_goods_receipt(
    goods_receipt_id: int,
    session_factory: SessionFactory | None = None,
) -> None:
    goods_receipt_id = _positive_int(goods_receipt_id, "goods_receipt_id")

    def cancel(session: Session) -> None:
        receipt = session.get(models.GoodsReceipt, goods_receipt_id)
        if receipt is None:
            raise RecordNotFoundError(
                f"Goods receipt {goods_receipt_id} tidak ditemukan."
            )
        if receipt.status != "draft":
            raise InvalidTransitionError(
                f"Goods receipt {goods_receipt_id} berstatus {receipt.status}; "
                "hanya draft yang dapat dibatalkan."
            )
        result = session.execute(
            update(models.GoodsReceipt)
            .where(
                models.GoodsReceipt.id == goods_receipt_id,
                models.GoodsReceipt.status == "draft",
            )
            .values(status="cancelled")
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Goods receipt {goods_receipt_id} berubah status selama "
                "pembatalan."
            )
        session.flush()

    _transaction(cancel, session_factory)


def _transition_purchase_order(
    purchase_order_id: int,
    expected_status: str,
    target_status: str,
    session_factory: SessionFactory | None,
) -> None:
    purchase_order_id = _positive_int(purchase_order_id, "purchase_order_id")

    def transition(session: Session) -> None:
        purchase_order = _purchase_order(session, purchase_order_id)
        if purchase_order.status != expected_status:
            raise InvalidTransitionError(
                f"Purchase order {purchase_order_id} berstatus "
                f"{purchase_order.status}; transisi ke {target_status} tidak "
                "valid."
            )
        now = _utcnow()
        values = {"status": target_status, "updated_at": now}
        if target_status == "approved":
            values["approved_at"] = now
        elif target_status == "ordered":
            values["ordered_at"] = now
        result = session.execute(
            update(models.PurchaseOrder)
            .where(
                models.PurchaseOrder.id == purchase_order_id,
                models.PurchaseOrder.status == expected_status,
            )
            .values(**values)
        )
        if result.rowcount != 1:
            raise InvalidTransitionError(
                f"Purchase order {purchase_order_id} berubah status selama "
                "transisi."
            )
        session.flush()

    _transaction(transition, session_factory)


def _transaction(operation, session_factory: SessionFactory | None):
    factory = SessionLocal if session_factory is None else session_factory
    with factory() as session:
        with session.begin():
            return operation(session)


def _customer_order(session: Session, order_id: int):
    order = session.get(models.CustomerOrder, order_id)
    if order is None:
        raise RecordNotFoundError(f"Customer order {order_id} tidak ditemukan.")
    return order


def _customer_order_items(session: Session, order_id: int):
    return (
        session.query(models.CustomerOrderItem)
        .filter(models.CustomerOrderItem.order_id == order_id)
        .order_by(models.CustomerOrderItem.id)
        .all()
    )


def _purchase_order(session: Session, purchase_order_id: int):
    purchase_order = session.get(models.PurchaseOrder, purchase_order_id)
    if purchase_order is None:
        raise RecordNotFoundError(
            f"Purchase order {purchase_order_id} tidak ditemukan."
        )
    return purchase_order


def _purchase_order_items(session: Session, purchase_order_id: int):
    return (
        session.query(models.PurchaseOrderItem)
        .filter(
            models.PurchaseOrderItem.purchase_order_id == purchase_order_id
        )
        .order_by(models.PurchaseOrderItem.id)
        .all()
    )


def _ensure_receivable_purchase_order(purchase_order: models.PurchaseOrder):
    if purchase_order.status not in {"ordered", "partially_received"}:
        raise InvalidTransitionError(
            f"Purchase order {purchase_order.id} berstatus "
            f"{purchase_order.status}; penerimaan hanya diizinkan untuk PO "
            "ordered atau partially_received."
        )


def _product_by_sku(session: Session, sku: str):
    product = session.query(models.Product).filter(
        models.Product.sku == sku
    ).one_or_none()
    if product is None:
        raise RecordNotFoundError(f"Produk dengan SKU {sku} tidak ditemukan.")
    return product


def _unique_inventory(
    session: Session,
    product_id: int,
    warehouse: str,
) -> models.Inventory:
    rows = (
        session.query(models.Inventory)
        .filter(
            models.Inventory.product_id == product_id,
            models.Inventory.warehouse == warehouse,
        )
        .order_by(models.Inventory.id)
        .all()
    )
    if not rows:
        raise InventoryNotFoundError(
            f"Inventory untuk product_id {product_id} di gudang "
            f"{warehouse} tidak ditemukan."
        )
    if len(rows) > 1:
        inventory_ids = ", ".join(str(row.id) for row in rows)
        raise InventoryAmbiguityError(
            f"Target inventory untuk product_id {product_id} di gudang "
            f"{warehouse} ambigu (baris: {inventory_ids}); operasi dibatalkan."
        )
    return rows[0]


def _lock_inventory(session: Session, inventory: models.Inventory):
    result = session.execute(
        update(models.Inventory)
        .where(
            models.Inventory.id == inventory.id,
            models.Inventory.current_stock == inventory.current_stock,
        )
        .values(current_stock=models.Inventory.current_stock)
    )
    if result.rowcount != 1:
        raise InventoryInvariantError(
            f"Stok inventory {inventory.id} berubah selama transaksi."
        )
    session.expire(inventory, ["current_stock"])
    return inventory


def _active_reserved_qty(session: Session, inventory_id: int) -> int:
    quantity = (
        session.query(func.coalesce(func.sum(models.InventoryReservation.qty), 0))
        .filter(
            models.InventoryReservation.inventory_id == inventory_id,
            models.InventoryReservation.status == "active",
        )
        .scalar()
    )
    return int(quantity)


def _order_lines(items: Sequence[Mapping]) -> list[dict]:
    if not isinstance(items, Sequence) or isinstance(items, (str, bytes)) or not items:
        raise OrderServiceError("Order harus memiliki setidaknya satu item.")
    lines = []
    for index, item in enumerate(items):
        if not isinstance(item, Mapping):
            raise OrderServiceError(f"Item order ke-{index + 1} tidak valid.")
        lines.append({
            "sku": _required_text(item.get("sku"), f"items[{index}].sku"),
            "warehouse": _required_text(
                item.get("warehouse"), f"items[{index}].warehouse"
            ),
            "qty": _positive_int(item.get("qty"), f"items[{index}].qty"),
        })
    return lines


def _purchase_order_lines(items: Sequence[Mapping]) -> list[dict]:
    if not isinstance(items, Sequence) or isinstance(items, (str, bytes)) or not items:
        raise OrderServiceError("Purchase order harus memiliki item.")
    lines = []
    for index, item in enumerate(items):
        if not isinstance(item, Mapping):
            raise OrderServiceError(f"Item PO ke-{index + 1} tidak valid.")
        lines.append({
            "sku": _required_text(item.get("sku"), f"items[{index}].sku"),
            "ordered_qty": _positive_int(
                item.get("ordered_qty"), f"items[{index}].ordered_qty"
            ),
        })
    return lines


def _receipt_lines(items: Sequence[Mapping]) -> list[dict]:
    if not isinstance(items, Sequence) or isinstance(items, (str, bytes)) or not items:
        raise OrderServiceError("Goods receipt harus memiliki item.")
    lines = []
    seen_item_ids = set()
    for index, item in enumerate(items):
        if not isinstance(item, Mapping):
            raise OrderServiceError(f"Item receipt ke-{index + 1} tidak valid.")
        po_item_id = _positive_int(
            item.get("purchase_order_item_id"),
            f"items[{index}].purchase_order_item_id",
        )
        if po_item_id in seen_item_ids:
            raise OrderServiceError(
                f"PO item {po_item_id} hanya boleh muncul sekali dalam satu "
                "goods receipt."
            )
        seen_item_ids.add(po_item_id)
        lines.append({
            "purchase_order_item_id": po_item_id,
            "qty": _positive_int(item.get("qty"), f"items[{index}].qty"),
        })
    return lines


def _required_text(value, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise OrderServiceError(f"{field} harus berupa teks yang tidak kosong.")
    return value.strip()


def _positive_int(value, field: str) -> int:
    if type(value) is not int or value <= 0:
        raise OrderServiceError(f"{field} harus berupa bilangan bulat positif.")
    return value


def _nonnegative_int(value, field: str) -> int:
    if type(value) is not int or value < 0:
        raise OrderServiceError(f"{field} harus berupa bilangan bulat non-negatif.")
    return value


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)
