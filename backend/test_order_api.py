import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import models
from database import Base, get_db
from main import app, get_order_service_session_factory


@pytest.fixture
def api():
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

    def override_get_db():
        with factory() as session:
            yield session

    original_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_order_service_session_factory] = lambda: factory
    with TestClient(app) as client:
        yield client, factory
    app.dependency_overrides.clear()
    app.dependency_overrides.update(original_overrides)
    engine.dispose()


def _catalog(factory, stock=10):
    with factory() as session:
        supplier = models.Supplier(name="Supplier")
        session.add(supplier)
        session.flush()
        product = models.Product(
            sku="SKU-1",
            name="Product",
            price=1,
            supplier_id=supplier.id,
        )
        session.add(product)
        session.flush()
        inventory = models.Inventory(
            product_id=product.id,
            warehouse="Main",
            current_stock=stock,
            min_stock=0,
        )
        session.add(inventory)
        session.commit()
        return supplier.id, product.id, inventory.id


def _create_order(client, qty=2):
    return client.post(
        "/orders",
        json={
            "customer_name": "Customer",
            "items": [{"sku": "SKU-1", "warehouse": "Main", "qty": qty}],
        },
    )


def _create_and_order_po(client, supplier_id, qty=10):
    response = client.post(
        "/purchase-orders",
        json={
            "supplier_id": supplier_id,
            "items": [{"sku": "SKU-1", "ordered_qty": qty}],
        },
    )
    assert response.status_code == 201
    purchase_order_id = response.json()["id"]
    assert client.post(
        f"/purchase-orders/{purchase_order_id}/approve"
    ).json()["status"] == "approved"
    assert client.post(
        f"/purchase-orders/{purchase_order_id}/place"
    ).json()["status"] == "ordered"
    return purchase_order_id


def _po_item_id(factory, purchase_order_id):
    with factory() as session:
        return (
            session.query(models.PurchaseOrderItem.id)
            .filter(
                models.PurchaseOrderItem.purchase_order_id == purchase_order_id
            )
            .scalar()
        )


def test_order_api_create_list_detail_confirm_ship_and_duplicate(api):
    client, factory = api
    _, _, inventory_id = _catalog(factory, stock=10)

    created = _create_order(client, qty=7)
    assert created.status_code == 201
    order_id = created.json()["id"]
    assert created.json()["status"] == "draft"
    assert client.get("/orders").json()[0]["id"] == order_id
    detail = client.get(f"/orders/{order_id}")
    assert detail.status_code == 200
    assert len(detail.json()["items"]) == 1
    item = detail.json()["items"][0]
    assert (item["sku"], item["warehouse"], item["qty"]) == (
        "SKU-1", "Main", 7
    )

    confirmed = client.post(f"/orders/{order_id}/confirm")
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "confirmed"
    duplicate_confirm = client.post(f"/orders/{order_id}/confirm")
    assert duplicate_confirm.status_code == 409
    assert "detail" in duplicate_confirm.json()
    assert "error" not in duplicate_confirm.json()

    shipped = client.post(f"/orders/{order_id}/ship")
    assert shipped.status_code == 200
    assert shipped.json()["status"] == "shipped"
    assert client.post(f"/orders/{order_id}/ship").status_code == 409
    with factory() as session:
        assert session.get(models.Inventory, inventory_id).current_stock == 3
        assert session.query(models.StockMovement).count() == 1
        assert session.query(models.InventoryReservation).one().status == "consumed"


def test_order_api_insufficient_stock_cancel_and_conflicting_transition(api):
    client, factory = api
    _, _, inventory_id = _catalog(factory, stock=3)

    too_large = _create_order(client, qty=4)
    assert too_large.status_code == 201
    order_id = too_large.json()["id"]
    insufficient = client.post(f"/orders/{order_id}/confirm")
    assert insufficient.status_code == 409
    assert "tidak cukup" in insufficient.json()["detail"]
    assert client.get(f"/orders/{order_id}").json()["status"] == "draft"

    order = _create_order(client, qty=2).json()
    order_id = order["id"]
    assert client.post(f"/orders/{order_id}/ship").status_code == 409
    assert client.post(f"/orders/{order_id}/confirm").status_code == 200
    cancelled = client.post(f"/orders/{order_id}/cancel")
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.post(f"/orders/{order_id}/cancel").status_code == 409

    with factory() as session:
        assert session.get(models.Inventory, inventory_id).current_stock == 3
        reservation = session.query(models.InventoryReservation).one()
        assert reservation.status == "released"
        assert session.query(models.StockMovement).count() == 0


def test_purchase_order_api_supports_partial_and_full_receipts(api):
    client, factory = api
    supplier_id, _, inventory_id = _catalog(factory, stock=1)
    purchase_order_id = _create_and_order_po(client, supplier_id, qty=10)
    assert client.get("/purchase-orders").json()[0]["id"] == purchase_order_id
    assert client.get(
        f"/purchase-orders/{purchase_order_id}"
    ).json()["status"] == "ordered"

    item_id = _po_item_id(factory, purchase_order_id)
    first_receipt = client.post(
        f"/purchase-orders/{purchase_order_id}/receipts",
        json={"items": [{"purchase_order_item_id": item_id, "qty": 4}]},
    )
    assert first_receipt.status_code == 201
    first_receipt_id = first_receipt.json()["id"]
    posted = client.post(
        f"/goods-receipts/{first_receipt_id}/post",
        json={"warehouse": "Main"},
    )
    assert posted.status_code == 200
    assert client.get(
        f"/purchase-orders/{purchase_order_id}"
    ).json()["status"] == "partially_received"
    assert client.get(
        f"/goods-receipts/{first_receipt_id}"
    ).json()["status"] == "posted"

    second_receipt = client.post(
        f"/purchase-orders/{purchase_order_id}/receipts",
        json={"items": [{"purchase_order_item_id": item_id, "qty": 6}]},
    )
    second_receipt_id = second_receipt.json()["id"]
    assert client.post(
        f"/goods-receipts/{second_receipt_id}/post",
        json={"warehouse": "Main"},
    ).status_code == 200
    assert client.get(
        f"/purchase-orders/{purchase_order_id}"
    ).json()["status"] == "received"
    assert client.post(
        f"/goods-receipts/{second_receipt_id}/post",
        json={"warehouse": "Main"},
    ).status_code == 409

    with factory() as session:
        assert session.get(models.Inventory, inventory_id).current_stock == 11
        assert sorted(
            row.quantity for row in session.query(models.StockMovement).all()
        ) == [4, 6]


def test_api_validation_missing_resources_and_manual_stock_ledger(api):
    client, factory = api
    _, _, inventory_id = _catalog(factory, stock=10)

    invalid = client.post(
        "/orders",
        json={
            "customer_name": "Customer",
            "unknown": True,
            "items": [{"sku": "SKU-1", "warehouse": "Main", "qty": 1}],
        },
    )
    assert invalid.status_code == 422
    assert client.get("/orders/999").status_code == 404
    assert client.get("/purchase-orders/999").status_code == 404
    assert client.post("/orders/999/confirm").status_code == 404
    assert client.post(
        "/purchase-orders",
        json={
            "supplier_id": 999,
            "items": [{"sku": "SKU-1", "ordered_qty": 1}],
        },
    ).status_code == 404

    order_id = _create_order(client, qty=4).json()["id"]
    assert client.post(f"/orders/{order_id}/confirm").status_code == 200
    conflict = client.post(
        "/inventory/update",
        json={"sku": "SKU-1", "warehouse": "Main", "current_stock": 3},
    )
    assert conflict.status_code == 409
    assert client.post(
        "/inventory/update",
        json={
            "sku": "SKU-1",
            "warehouse": "Main",
            "current_stock": 6,
            "extra": "forbidden",
        },
    ).status_code == 422
    adjusted = client.post(
        "/inventory/update",
        json={"sku": "SKU-1", "warehouse": "Main", "current_stock": 6},
    )
    assert adjusted.status_code == 200
    assert adjusted.json()["old_stock"] == 10
    assert adjusted.json()["current_stock"] == 6
    repeated_adjustment = client.post(
        "/inventory/update",
        json={"sku": "SKU-1", "warehouse": "Main", "current_stock": 6},
    )
    assert repeated_adjustment.status_code == 200
    inventory = client.get("/inventory").json()[0]
    assert inventory["active_reserved_stock"] == 4
    assert inventory["available_stock"] == 2
    movements = client.get("/inventory/movements").json()
    assert len(movements) == 1
    assert movements[0]["movement_type"] == "manual_adjustment"
    assert movements[0]["quantity"] == -4
    assert client.get(
        "/inventory/movements", params={"sku": "MISSING"}
    ).json() == []
