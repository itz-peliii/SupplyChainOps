from datetime import date, timedelta
from dataclasses import replace

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import approval_service
import harness
import models
from approval_service import ApprovalStateError, resolve_run_approval
from database import Base
from harness import run_harness
from tool_registry import TOOLS_BY_NAME
import tools


@pytest.fixture
def workflow_db(monkeypatch):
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
    monkeypatch.setattr(tools, "SessionLocal", factory)
    monkeypatch.setattr(approval_service, "SessionLocal", factory)
    monkeypatch.setattr(harness, "SessionLocal", factory)

    with factory() as session:
        supplier = models.Supplier(name="Supplier")
        product = models.Product(
            sku="SKU-1",
            name="Product",
            price=1,
            supplier=supplier,
        )
        inventory = models.Inventory(
            product=product,
            warehouse="Main",
            current_stock=2,
            min_stock=5,
        )
        session.add_all([supplier, product, inventory])
        session.add(models.Sale(
            product=product,
            warehouse="Main",
            qty=120,
            sold_at=date.today(),
        ))
        session.commit()
        supplier_id = supplier.id
        product_id = product.id
        inventory_id = inventory.id

    yield factory, supplier_id, product_id, inventory_id
    engine.dispose()


def _decision_runner(action, action_input, run_id, registry=None, saver=None):
    return run_harness(
        "process this workflow",
        decision_provider=lambda *_: {
            "action": action,
            "action_input": action_input,
        },
        tool_registry=registry,
        step_logger=lambda *_: None,
        approval_saver=saver,
        run_id=run_id,
    )


def _row_count(factory, model):
    with factory() as session:
        return session.query(model).count()


def test_agent_reads_inventory_and_sales_then_calculates_restock(workflow_db):
    _, _, _, inventory_id = workflow_db
    with workflow_db[0]() as session:
        inventory = session.get(models.Inventory, inventory_id)
        order = models.CustomerOrder(
            customer_name="Existing customer",
            status="confirmed",
        )
        item = models.CustomerOrderItem(
            order=order,
            product_id=inventory.product_id,
            sku="SKU-1",
            warehouse="Main",
            qty=1,
        )
        session.add(models.InventoryReservation(
            order_item=item,
            inventory=inventory,
            qty=1,
            status="active",
        ))
        session.commit()

    decisions = iter([
        {
            "action": "query_inventory",
            "action_input": {"warehouse": "Main", "low_stock_only": False},
        },
        {
            "action": "get_sales_average",
            "action_input": {
                "sku": "SKU-1",
                "warehouse": "Main",
                "days": 30,
            },
        },
        {
            "action": "calculate_restock",
            "action_input": {
                "avg_daily_sales": 4,
                "lead_time_days": 4,
                "current_stock": 1,
            },
        },
        {"action": "final", "action_input": {"answer": "Restock dihitung."}},
    ])

    result = run_harness(
        "check sales and calculate restock",
        decision_provider=lambda *_: next(decisions),
        step_logger=lambda *_: None,
        run_id="run-read-workflow",
    )

    assert result["status"] == "completed"
    stock = result["trace"][0]["observation"][0]
    assert stock["current_stock"] == 2
    assert stock["active_reserved_stock"] == 1
    assert stock["available_stock"] == 1
    assert result["trace"][1]["observation"]["total_sold"] == 120
    assert result["trace"][2]["observation"] == {
        "safety_stock": 6,
        "reorder_point": 22,
        "qty_to_order": 21,
    }
    with workflow_db[0]() as session:
        assert session.get(models.Inventory, inventory_id).current_stock == 2
        assert session.query(models.StockMovement).count() == 0


@pytest.mark.parametrize(
    "action,action_input",
    [
        (
            "create_customer_order",
            {
                "customer_name": "Customer",
                "items": [{"sku": "SKU-1", "qty": 2}],
            },
        ),
        ("not_registered", {}),
    ],
)
def test_invalid_arguments_and_unknown_tools_never_run(
    workflow_db, action, action_input
):
    factory = workflow_db[0]
    result = _decision_runner(
        action, action_input, "run-invalid-" + action
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "validation_error"
    assert _row_count(factory, models.CustomerOrder) == 0
    assert _row_count(factory, models.PurchaseOrder) == 0
    assert _row_count(factory, models.AgentRun) == 0


@pytest.mark.parametrize(
    "action,action_input,entity",
    [
        (
            "create_customer_order",
            {
                "customer_name": "Customer",
                "items": [{
                    "sku": "SKU-1",
                    "warehouse": "Main",
                    "qty": 2,
                }],
            },
            models.CustomerOrder,
        ),
        (
            "create_purchase_order",
            {
                "supplier_id": 1,
                "items": [{"sku": "SKU-1", "ordered_qty": 3}],
            },
            models.PurchaseOrder,
        ),
    ],
)
def test_draft_write_waits_for_approval_and_uses_saved_arguments_once(
    workflow_db, action, action_input, entity
):
    factory = workflow_db[0]
    qty_key = "qty" if action == "create_customer_order" else "ordered_qty"
    original_qty = action_input["items"][0][qty_key]
    run_id = f"run-pending-{action}"
    pending = _decision_runner(action, action_input, run_id)

    assert pending["status"] == "awaiting_approval"
    assert pending["trace"][0]["status"] == "awaiting_approval"
    assert _row_count(factory, entity) == 0
    with factory() as session:
        saved = session.get(models.AgentRun, run_id)
        assert saved.status == "awaiting_approval"
        assert action in saved.pending_action_json

    action_input["items"][0][qty_key] = 99
    result = resolve_run_approval(
        run_id,
        "approve",
        session_factory=factory,
        tool_registry=TOOLS_BY_NAME,
    )

    assert result["status"] == "completed"
    assert result["trace"][-1]["action"] == action
    with factory() as session:
        assert session.query(entity).count() == 1
        if action == "create_customer_order":
            saved_item = session.query(models.CustomerOrderItem).one()
            assert saved_item.qty == original_qty
        else:
            saved_item = session.query(models.PurchaseOrderItem).one()
            assert saved_item.ordered_qty == original_qty

    with pytest.raises(ApprovalStateError) as duplicate:
        resolve_run_approval(
            run_id,
            "approve",
            session_factory=factory,
            tool_registry=TOOLS_BY_NAME,
        )
    assert duplicate.value.status_code == 409
    assert _row_count(factory, entity) == 1


@pytest.mark.parametrize("decision", ["reject", "expire"])
def test_rejection_and_expiration_never_create_drafts(workflow_db, decision):
    factory = workflow_db[0]
    run_id = f"run-{decision}-draft"
    pending = _decision_runner(
        "create_customer_order",
        {
            "customer_name": "Customer",
            "items": [{
                "sku": "SKU-1",
                "warehouse": "Main",
                "qty": 2,
            }],
        },
        run_id,
    )
    assert pending["status"] == "awaiting_approval"

    if decision == "expire":
        with factory() as session:
            run = session.get(models.AgentRun, run_id)
            run.expires_at = approval_service.utc_now() - timedelta(seconds=1)
            session.commit()
        result = resolve_run_approval(
            run_id,
            "approve",
            session_factory=factory,
            tool_registry=TOOLS_BY_NAME,
        )
        assert result["status"] == "expired"
    else:
        result = resolve_run_approval(
            run_id,
            "reject",
            session_factory=factory,
            tool_registry=TOOLS_BY_NAME,
        )
        assert result["status"] == "rejected"

    assert _row_count(factory, models.CustomerOrder) == 0
    assert _row_count(factory, models.CustomerOrderItem) == 0
    with factory() as session:
        assert session.query(models.StockMovement).count() == 0


def test_approval_rejects_unregistered_tool_and_invalid_saved_args(workflow_db):
    factory = workflow_db[0]
    for run_id, action, action_input in [
        ("run-unknown-pending", "missing_tool", {}),
        (
            "run-invalid-pending",
            "create_customer_order",
            {
                "customer_name": "Customer",
                "items": [{"sku": "SKU-1", "qty": 1}],
            },
        ),
    ]:
        approval_service.save_pending_run(
            run_id,
            "task",
            [],
            {"action": action, "input": action_input, "details": {}},
            approval_service.utc_now() + timedelta(minutes=5),
            factory,
        )
        with pytest.raises(ApprovalStateError) as error:
            resolve_run_approval(
                run_id,
                "approve",
                session_factory=factory,
                tool_registry=TOOLS_BY_NAME,
            )
        assert error.value.status_code == 409

    assert _row_count(factory, models.CustomerOrder) == 0
    assert _row_count(factory, models.PurchaseOrder) == 0


def test_approval_tool_error_is_logged_without_creating_a_draft(workflow_db):
    factory = workflow_db[0]
    calls = []

    def failed_handler(**kwargs):
        calls.append(kwargs)
        return {"error": "mock write failure"}

    definition = replace(
        TOOLS_BY_NAME["create_customer_order"],
        handler=failed_handler,
    )
    registry = {"create_customer_order": definition}
    run_id = "run-tool-error"
    pending = _decision_runner(
        "create_customer_order",
        {
            "customer_name": "Customer",
            "items": [{
                "sku": "SKU-1",
                "warehouse": "Main",
                "qty": 2,
            }],
        },
        run_id,
        registry=registry,
    )
    assert pending["status"] == "awaiting_approval"
    result = resolve_run_approval(
        run_id,
        "approve",
        session_factory=factory,
        tool_registry=registry,
    )

    assert result["status"] == "failed"
    assert result["error_type"] == "tool_failure"
    assert len(calls) == 1
    assert _row_count(factory, models.CustomerOrder) == 0
    with factory() as session:
        log = session.query(models.ExecutionLog).filter_by(run_id=run_id).one()
        assert log.tool_name == "create_customer_order"
        assert log.status == "failed"


def test_update_stock_approval_uses_service_and_preserves_ledger(workflow_db):
    factory = workflow_db[0]
    run_id = "run-update-stock"
    result = _decision_runner(
        "update_stock",
        {"sku": "SKU-1", "warehouse": "Main", "new_stock": 7},
        run_id,
    )
    assert result["status"] == "awaiting_approval"
    with factory() as session:
        inventory = session.query(models.Inventory).one()
        assert inventory.current_stock == 2
        assert session.query(models.StockMovement).count() == 0

    approved = resolve_run_approval(
        run_id,
        "approve",
        session_factory=factory,
        tool_registry=TOOLS_BY_NAME,
    )
    assert approved["status"] == "completed"
    with factory() as session:
        inventory = session.query(models.Inventory).one()
        movement = session.query(models.StockMovement).one()
        assert inventory.current_stock == 7
        assert movement.quantity == 5
        assert movement.movement_type == "manual_adjustment"

    with pytest.raises(ApprovalStateError):
        resolve_run_approval(
            run_id,
            "approve",
            session_factory=factory,
            tool_registry=TOOLS_BY_NAME,
        )
    assert _row_count(factory, models.StockMovement) == 1
