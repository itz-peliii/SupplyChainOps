import json
from datetime import datetime, timedelta

import models
import pytest
import approval_service
from database import Base, get_db
from fastapi.testclient import TestClient
from main import app, get_order_service_session_factory
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


@pytest.fixture
def history_api():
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


def _catalog(factory):
    with factory() as session:
        supplier = models.Supplier(name="History Supplier")
        session.add(supplier)
        session.flush()
        product = models.Product(
            sku="HISTORY-SKU",
            name="History Product",
            price=1,
            supplier_id=supplier.id,
        )
        session.add(product)
        session.flush()
        session.add(
            models.Inventory(
                product_id=product.id,
                warehouse="Main",
                current_stock=20,
                min_stock=0,
            )
        )
        session.add(
            models.Inventory(
                product_id=product.id,
                warehouse="Secondary",
                current_stock=5,
                min_stock=0,
            )
        )
        session.commit()
        return supplier.id


def _create_order(client, customer_name):
    response = client.post(
        "/orders",
        json={
            "customer_name": customer_name,
            "items": [
                {"sku": "HISTORY-SKU", "warehouse": "Main", "qty": 2}
            ],
        },
    )
    assert response.status_code == 201
    return response.json()["id"]


def _create_ordered_po(client, supplier_id, qty=10):
    response = client.post(
        "/purchase-orders",
        json={
            "supplier_id": supplier_id,
            "items": [{"sku": "HISTORY-SKU", "ordered_qty": qty}],
        },
    )
    assert response.status_code == 201
    purchase_order_id = response.json()["id"]
    assert client.post(
        f"/purchase-orders/{purchase_order_id}/approve"
    ).status_code == 200
    assert client.post(
        f"/purchase-orders/{purchase_order_id}/place"
    ).status_code == 200
    return purchase_order_id


def _create_receipt(client, factory, purchase_order_id, qty):
    with factory() as session:
        item_id = (
            session.query(models.PurchaseOrderItem.id)
            .filter_by(purchase_order_id=purchase_order_id)
            .scalar()
        )
    response = client.post(
        f"/purchase-orders/{purchase_order_id}/receipts",
        json={"items": [{"purchase_order_item_id": item_id, "qty": qty}]},
    )
    assert response.status_code == 201
    return response.json()["id"]


def test_order_and_purchase_order_history_filters_and_pagination(history_api):
    client, factory = history_api
    supplier_id = _catalog(factory)
    base = datetime(2025, 1, 1, 12)

    order_ids = [
        _create_order(client, f"Customer {index}")
        for index in range(1, 4)
    ]
    assert client.post(f"/orders/{order_ids[0]}/cancel").status_code == 200

    purchase_order_ids = []
    for _ in range(3):
        response = client.post(
            "/purchase-orders",
            json={
                "supplier_id": supplier_id,
                "items": [{"sku": "HISTORY-SKU", "ordered_qty": 3}],
            },
        )
        assert response.status_code == 201
        purchase_order_ids.append(response.json()["id"])
    assert client.post(
        f"/purchase-orders/{purchase_order_ids[1]}/approve"
    ).status_code == 200

    with factory() as session:
        for index, order_id in enumerate(order_ids):
            session.get(models.CustomerOrder, order_id).created_at = (
                base + timedelta(days=index)
            )
        for index, purchase_order_id in enumerate(purchase_order_ids):
            session.get(models.PurchaseOrder, purchase_order_id).created_at = (
                base + timedelta(days=index)
            )
        session.commit()

    order_page = client.get("/orders?limit=1&offset=1")
    assert order_page.status_code == 200
    assert [row["id"] for row in order_page.json()] == [order_ids[1]]
    filtered_orders = client.get(
        "/orders",
        params={
            "created_at_from": "2025-01-02T00:00:00",
            "created_at_to": "2025-01-02T23:59:59",
        },
    )
    assert [row["id"] for row in filtered_orders.json()] == [order_ids[1]]
    cancelled_orders = client.get("/orders?status=cancelled")
    assert [row["id"] for row in cancelled_orders.json()] == [order_ids[0]]
    assert client.get(
        "/orders?created_at_from=2025-02-01T00:00:00"
    ).json() == []
    assert client.get(
        "/orders?created_at_from=2025-02-02T00:00:00"
        "&created_at_to=2025-02-01T00:00:00"
    ).status_code == 422

    po_page = client.get("/purchase-orders?limit=1&offset=1")
    assert po_page.status_code == 200
    assert [row["id"] for row in po_page.json()] == [purchase_order_ids[1]]
    filtered_pos = client.get(
        "/purchase-orders",
        params={
            "created_at_from": "2025-01-02T00:00:00",
            "created_at_to": "2025-01-02T23:59:59",
        },
    )
    assert [row["id"] for row in filtered_pos.json()] == [
        purchase_order_ids[1]
    ]
    approved_pos = client.get("/purchase-orders?status=approved")
    assert [row["id"] for row in approved_pos.json()] == [
        purchase_order_ids[1]
    ]
    assert client.get(
        "/purchase-orders?created_at_from=2025-02-01T00:00:00"
    ).json() == []


def test_goods_receipt_history_filters_pagination_and_po_detail(history_api):
    client, factory = history_api
    supplier_id = _catalog(factory)
    purchase_order_id = _create_ordered_po(client, supplier_id, qty=10)

    posted_receipt_id = _create_receipt(
        client, factory, purchase_order_id, qty=4
    )
    posted = client.post(
        f"/goods-receipts/{posted_receipt_id}/post",
        json={"warehouse": "Main"},
    )
    assert posted.status_code == 200

    draft_receipt_id = _create_receipt(
        client, factory, purchase_order_id, qty=2
    )
    with factory() as session:
        empty_receipt = models.GoodsReceipt(
            purchase_order_id=purchase_order_id,
            status="draft",
            received_at=datetime(2025, 1, 3),
            created_at=datetime(2025, 1, 3),
        )
        session.add(empty_receipt)
        session.commit()
        empty_receipt_id = empty_receipt.id
        session.get(models.GoodsReceipt, posted_receipt_id).created_at = datetime(
            2025, 1, 1
        )
        session.get(models.GoodsReceipt, draft_receipt_id).created_at = datetime(
            2025, 1, 2
        )
        empty_receipt.created_at = datetime(2025, 1, 3)
        session.commit()

    all_receipts = client.get("/goods-receipts?limit=10")
    assert all_receipts.status_code == 200
    receipts_by_id = {row["id"]: row for row in all_receipts.json()}
    assert set(receipts_by_id) == {
        posted_receipt_id,
        draft_receipt_id,
        empty_receipt_id,
    }
    assert receipts_by_id[posted_receipt_id]["warehouse"] == "Main"
    assert receipts_by_id[posted_receipt_id]["items"][0]["qty"] == 4
    assert receipts_by_id[draft_receipt_id]["warehouse"] is None
    assert receipts_by_id[empty_receipt_id]["items"] == []

    page = client.get("/goods-receipts?limit=1&offset=1")
    assert page.status_code == 200
    assert len(page.json()) == 1
    assert page.json()[0]["id"] == draft_receipt_id
    by_warehouse = client.get("/goods-receipts?warehouse=Main")
    assert [row["id"] for row in by_warehouse.json()] == [posted_receipt_id]
    by_po = client.get(
        "/goods-receipts",
        params={"purchase_order_id": purchase_order_id},
    )
    assert len(by_po.json()) == 3
    by_status = client.get("/goods-receipts?status=posted")
    assert [row["id"] for row in by_status.json()] == [posted_receipt_id]
    assert client.get("/goods-receipts?status=cancelled").json() == []
    assert client.get("/goods-receipts/99999").status_code == 404

    detail = client.get(f"/purchase-orders/{purchase_order_id}")
    assert detail.status_code == 200
    related_receipts = detail.json()["receipts"]
    assert {row["id"] for row in related_receipts} == {
        posted_receipt_id,
        draft_receipt_id,
        empty_receipt_id,
    }
    posted_detail = next(
        row for row in related_receipts if row["id"] == posted_receipt_id
    )
    assert posted_detail["warehouse"] == "Main"
    assert posted_detail["items"][0]["sku"] == "HISTORY-SKU"


def test_agent_run_history_pagination_status_expiry_and_dates(history_api):
    client, factory = history_api
    base = datetime(2025, 3, 1, 12)
    with factory() as session:
        session.add_all(
            [
                models.AgentRun(
                    run_id="run-completed",
                    task="completed task",
                    status="completed",
                    trace_json=json.dumps([{"step": 1}, {"step": 2}]),
                    result_json=json.dumps({"answer": "done"}),
                    created_at=base,
                    updated_at=base,
                ),
                models.AgentRun(
                    run_id="run-expired",
                    task="expired task",
                    status="awaiting_approval",
                    trace_json=json.dumps([{"step": 1}]),
                    expires_at=base - timedelta(seconds=1),
                    created_at=base + timedelta(days=1),
                    updated_at=base + timedelta(days=1),
                ),
            ]
        )
        session.commit()

    history = client.get("/runs?limit=1&offset=0")
    assert history.status_code == 200
    assert history.json()[0]["run_id"] == "run-expired"
    assert history.json()[0]["status"] == "expired"
    assert history.json()[0]["trace_step_count"] == 1
    next_page = client.get("/runs?limit=1&offset=1")
    assert next_page.status_code == 200
    assert next_page.json()[0]["run_id"] == "run-completed"

    completed = client.get("/runs?status=completed")
    assert len(completed.json()) == 1
    assert completed.json()[0]["status"] == "completed"
    assert completed.json()[0]["trace_step_count"] == 2
    expired = client.get("/runs?status=expired")
    assert [row["run_id"] for row in expired.json()] == ["run-expired"]
    assert client.get("/runs?status=awaiting_approval").json() == []
    date_range = client.get(
        "/runs",
        params={
            "created_at_from": "2025-03-01T00:00:00",
            "created_at_to": "2025-03-01T23:59:59",
        },
    )
    assert [row["run_id"] for row in date_range.json()] == ["run-completed"]


def test_history_endpoints_handle_empty_and_missing_resources(
    history_api, monkeypatch
):
    client, factory = history_api
    monkeypatch.setattr(approval_service, "SessionLocal", factory)

    assert client.get("/goods-receipts").json() == []
    assert client.get("/runs").json() == []
    assert client.get("/goods-receipts/404").status_code == 404
    assert client.get("/purchase-orders/404").status_code == 404
    missing_run = client.get("/runs/missing-run")
    assert missing_run.status_code == 404
    assert missing_run.json()["detail"]["error"] == "Run tidak ditemukan."
