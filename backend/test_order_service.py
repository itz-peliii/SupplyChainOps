import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import models
from database import Base
from order_service import (
    DuplicateReceiptError,
    InsufficientStockError,
    InvalidTransitionError,
    InventoryAmbiguityError,
    OverReceiptError,
    approve_purchase_order,
    cancel_customer_order,
    confirm_customer_order,
    create_customer_order,
    create_goods_receipt,
    create_purchase_order,
    place_purchase_order,
    post_goods_receipt,
    ship_customer_order,
)


@pytest.fixture
def session_factory():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    yield factory
    engine.dispose()


def _catalog(session_factory, stock=10, sku="SKU-1", warehouse="Main"):
    with session_factory() as session:
        supplier = models.Supplier(name="Supplier")
        session.add(supplier)
        session.flush()
        product = models.Product(
            sku=sku,
            name="Product",
            price=1,
            supplier_id=supplier.id,
        )
        session.add(product)
        session.flush()
        inventory = models.Inventory(
            product_id=product.id,
            warehouse=warehouse,
            current_stock=stock,
            min_stock=0,
        )
        session.add(inventory)
        session.commit()
        return supplier.id, product.id, inventory.id


def _order(session_factory, qty=1, sku="SKU-1", warehouse="Main"):
    return create_customer_order(
        "Customer",
        [{"sku": sku, "warehouse": warehouse, "qty": qty}],
        session_factory,
    )


def _purchase_order(session_factory, supplier_id, qty=10):
    purchase_order_id = create_purchase_order(
        supplier_id,
        [{"sku": "SKU-1", "ordered_qty": qty}],
        session_factory,
    )
    with session_factory() as session:
        item_id = (
            session.query(models.PurchaseOrderItem.id)
            .filter(
                models.PurchaseOrderItem.purchase_order_id == purchase_order_id
            )
            .scalar()
        )
    return purchase_order_id, item_id


def _order_item_id(session_factory, order_id):
    with session_factory() as session:
        return (
            session.query(models.CustomerOrderItem.id)
            .filter(models.CustomerOrderItem.order_id == order_id)
            .scalar()
        )


def test_order_draft_confirm_ship_and_duplicate_shipment(session_factory):
    _, _, inventory_id = _catalog(session_factory, stock=10)
    order_id = _order(session_factory, qty=7)

    confirm_customer_order(order_id, session_factory)
    with session_factory() as session:
        order = session.get(models.CustomerOrder, order_id)
        inventory = session.get(models.Inventory, inventory_id)
        reservation = (
            session.query(models.InventoryReservation)
            .filter(models.InventoryReservation.order_item_id
                    == session.query(models.CustomerOrderItem.id)
                    .filter(models.CustomerOrderItem.order_id == order_id)
                    .scalar())
            .one()
        )
        assert order.status == "confirmed"
        assert inventory.current_stock == 10
        assert reservation.status == "active"
        assert reservation.qty == 7

    ship_customer_order(order_id, session_factory)
    with session_factory() as session:
        order = session.get(models.CustomerOrder, order_id)
        inventory = session.get(models.Inventory, inventory_id)
        reservation = session.query(models.InventoryReservation).one()
        movement = session.query(models.StockMovement).one()
        assert order.status == "shipped"
        assert inventory.current_stock == 3
        assert reservation.status == "consumed"
        assert movement.quantity == -7
        assert movement.movement_type == "order_shipment"
        assert movement.order_item_id == _order_item_id(
            session_factory, order_id
        )

    with pytest.raises(InvalidTransitionError, match="hanya confirmed"):
        ship_customer_order(order_id, session_factory)
    with session_factory() as session:
        assert session.query(models.StockMovement).count() == 1
        assert session.get(models.Inventory, inventory_id).current_stock == 3


def test_confirmation_checks_available_stock_including_reservations(session_factory):
    _catalog(session_factory, stock=5)
    first_order = _order(session_factory, qty=4)
    second_order = _order(session_factory, qty=2)

    confirm_customer_order(first_order, session_factory)
    with pytest.raises(InsufficientStockError, match="dibutuhkan 2, tersedia 1"):
        confirm_customer_order(second_order, session_factory)

    with session_factory() as session:
        assert session.get(models.CustomerOrder, first_order).status == "confirmed"
        assert session.get(models.CustomerOrder, second_order).status == "draft"
        assert session.query(models.InventoryReservation).count() == 1
        assert session.query(models.Inventory).one().current_stock == 5


def test_cancel_confirmed_order_releases_reservation_without_stock_movement(
    session_factory,
):
    _, _, inventory_id = _catalog(session_factory, stock=9)
    order_id = _order(session_factory, qty=5)
    confirm_customer_order(order_id, session_factory)

    cancel_customer_order(order_id, session_factory)

    with session_factory() as session:
        assert session.get(models.CustomerOrder, order_id).status == "cancelled"
        assert session.get(models.Inventory, inventory_id).current_stock == 9
        assert session.query(models.InventoryReservation).one().status == "released"
        assert session.query(models.StockMovement).count() == 0

    with pytest.raises(InvalidTransitionError):
        cancel_customer_order(order_id, session_factory)


def test_ambiguous_inventory_target_stops_order_confirmation(session_factory):
    _, product_id, _ = _catalog(session_factory, stock=10)
    with session_factory() as session:
        session.add(models.Inventory(
            product_id=product_id,
            warehouse="Main",
            current_stock=4,
            min_stock=0,
        ))
        session.commit()
    order_id = _order(session_factory, qty=2)

    with pytest.raises(InventoryAmbiguityError, match="ambigu"):
        confirm_customer_order(order_id, session_factory)

    with session_factory() as session:
        assert session.get(models.CustomerOrder, order_id).status == "draft"
        assert session.query(models.InventoryReservation).count() == 0
        assert session.query(models.StockMovement).count() == 0


def test_shipment_failure_rolls_back_stock_reservations_and_ledger(
    session_factory,
):
    _, _, inventory_id = _catalog(session_factory, stock=10)
    order_id = create_customer_order(
        "Customer",
        [
            {"sku": "SKU-1", "warehouse": "Main", "qty": 2},
            {"sku": "SKU-1", "warehouse": "Main", "qty": 3},
        ],
        session_factory,
    )
    confirm_customer_order(order_id, session_factory)

    def fail_when_adding_movement(session, _, __):
        if any(isinstance(row, models.StockMovement) for row in session.new):
            raise RuntimeError("simulated ledger failure")

    event.listen(session_factory.class_, "before_flush", fail_when_adding_movement)
    try:
        with pytest.raises(RuntimeError, match="simulated ledger failure"):
            ship_customer_order(order_id, session_factory)
    finally:
        event.remove(
            session_factory.class_, "before_flush", fail_when_adding_movement
        )

    with session_factory() as session:
        assert session.get(models.CustomerOrder, order_id).status == "confirmed"
        assert session.get(models.Inventory, inventory_id).current_stock == 10
        assert {
            row.status
            for row in session.query(models.InventoryReservation).all()
        } == {"active"}
        assert session.query(models.StockMovement).count() == 0


def test_purchase_order_full_receipt_updates_stock_and_rejects_repost(
    session_factory,
):
    supplier_id, _, inventory_id = _catalog(session_factory, stock=3)
    purchase_order_id, item_id = _purchase_order(
        session_factory, supplier_id, qty=8
    )
    approve_purchase_order(purchase_order_id, session_factory)
    place_purchase_order(purchase_order_id, session_factory)
    receipt_id = create_goods_receipt(
        purchase_order_id,
        [{"purchase_order_item_id": item_id, "qty": 8}],
        session_factory=session_factory,
    )

    post_goods_receipt(receipt_id, "Main", session_factory)

    with session_factory() as session:
        assert session.get(models.PurchaseOrder, purchase_order_id).status == "received"
        assert session.get(models.PurchaseOrderItem, item_id).received_qty == 8
        assert session.get(models.GoodsReceipt, receipt_id).status == "posted"
        assert session.get(models.Inventory, inventory_id).current_stock == 11
        movement = session.query(models.StockMovement).one()
        assert movement.quantity == 8
        assert movement.movement_type == "purchase_receipt"
        assert movement.goods_receipt_item_id == session.query(
            models.GoodsReceiptItem.id
        ).scalar()

    with pytest.raises(DuplicateReceiptError, match="sudah diposting"):
        post_goods_receipt(receipt_id, "Main", session_factory)
    with session_factory() as session:
        assert session.get(models.Inventory, inventory_id).current_stock == 11
        assert session.query(models.StockMovement).count() == 1


def test_purchase_order_supports_partial_then_full_receipt(session_factory):
    supplier_id, _, inventory_id = _catalog(session_factory, stock=2)
    purchase_order_id, item_id = _purchase_order(
        session_factory, supplier_id, qty=10
    )
    approve_purchase_order(purchase_order_id, session_factory)
    place_purchase_order(purchase_order_id, session_factory)

    first_receipt = create_goods_receipt(
        purchase_order_id,
        [{"purchase_order_item_id": item_id, "qty": 4}],
        session_factory=session_factory,
    )
    post_goods_receipt(first_receipt, "Main", session_factory)
    with session_factory() as session:
        assert session.get(
            models.PurchaseOrder, purchase_order_id
        ).status == "partially_received"
        assert session.get(models.PurchaseOrderItem, item_id).received_qty == 4
        assert session.get(models.Inventory, inventory_id).current_stock == 6

    second_receipt = create_goods_receipt(
        purchase_order_id,
        [{"purchase_order_item_id": item_id, "qty": 6}],
        session_factory=session_factory,
    )
    post_goods_receipt(second_receipt, "Main", session_factory)
    with session_factory() as session:
        assert session.get(models.PurchaseOrder, purchase_order_id).status == "received"
        assert session.get(models.PurchaseOrderItem, item_id).received_qty == 10
        assert session.get(models.Inventory, inventory_id).current_stock == 12
        assert sorted(
            movement.quantity
            for movement in session.query(models.StockMovement).all()
        ) == [4, 6]


def test_overreceipt_is_rejected_without_changing_stock_or_po(session_factory):
    supplier_id, _, inventory_id = _catalog(session_factory, stock=1)
    purchase_order_id, item_id = _purchase_order(
        session_factory, supplier_id, qty=10
    )
    approve_purchase_order(purchase_order_id, session_factory)
    place_purchase_order(purchase_order_id, session_factory)
    first_receipt = create_goods_receipt(
        purchase_order_id,
        [{"purchase_order_item_id": item_id, "qty": 6}],
        session_factory=session_factory,
    )
    duplicate_receipt = create_goods_receipt(
        purchase_order_id,
        [{"purchase_order_item_id": item_id, "qty": 6}],
        session_factory=session_factory,
    )
    post_goods_receipt(first_receipt, "Main", session_factory)

    with pytest.raises(OverReceiptError):
        post_goods_receipt(duplicate_receipt, "Main", session_factory)

    with session_factory() as session:
        assert session.get(models.PurchaseOrderItem, item_id).received_qty == 6
        assert session.get(models.PurchaseOrder, purchase_order_id).status == "partially_received"
        assert session.get(models.Inventory, inventory_id).current_stock == 7
        assert session.get(
            models.GoodsReceipt, duplicate_receipt
        ).status == "draft"
        assert session.query(models.StockMovement).count() == 1


def test_purchase_order_receipt_rejects_invalid_transitions(session_factory):
    supplier_id, _, _ = _catalog(session_factory)
    purchase_order_id, item_id = _purchase_order(
        session_factory, supplier_id, qty=5
    )

    with pytest.raises(InvalidTransitionError, match="transisi ke ordered"):
        place_purchase_order(purchase_order_id, session_factory)
    with pytest.raises(InvalidTransitionError, match="hanya diizinkan"):
        create_goods_receipt(
            purchase_order_id,
            [{"purchase_order_item_id": item_id, "qty": 1}],
            session_factory=session_factory,
        )
