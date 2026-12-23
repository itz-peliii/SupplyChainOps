import json
from datetime import datetime, timezone

from fastapi import FastAPI, Depends, HTTPException, Path, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session, joinedload, selectinload
from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, func, or_
from typing import Literal

from approval_service import (
    ApprovalStateError,
    get_run_approval,
    resolve_run_approval,
    utc_now,
)
from database import SessionLocal, get_db
from harness import run_harness
import models
from order_service import (
    InsufficientStockError,
    InvalidTransitionError,
    InventoryAmbiguityError,
    InventoryInvariantError,
    OrderServiceError,
    OverReceiptError,
    RecordNotFoundError,
    approve_purchase_order,
    cancel_customer_order,
    cancel_goods_receipt,
    cancel_purchase_order,
    confirm_customer_order,
    create_customer_order,
    create_goods_receipt,
    create_purchase_order,
    place_purchase_order,
    post_goods_receipt,
    set_inventory_stock,
    ship_customer_order,
)
from schemas import (
    CreateCustomerOrderRequest,
    CreateGoodsReceiptRequest,
    CreatePurchaseOrderRequest,
    AgentRunHistoryResponse,
    CustomerOrderResponse,
    GoodsReceiptResponse,
    InventoryAvailabilityResponse,
    InventoryStockUpdateRequest,
    InventoryStockUpdateResponse,
    PostGoodsReceiptRequest,
    PurchaseOrderDetailResponse,
    PurchaseOrderResponse,
    ResourceStatusResponse,
    StockMovementResponse,
)
from tool_registry import TOOLS_BY_NAME

app = FastAPI(title="SupplyChainOps API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],   # frontend Next.js nanti
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- Model request untuk /run-task ----------
class TaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command: str


class ApprovalDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["approve", "reject"]


def get_order_service_session_factory():
    return SessionLocal


def _call_order_service(operation, *args, **kwargs):
    try:
        return operation(*args, **kwargs)
    except RecordNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (
        InsufficientStockError,
        InvalidTransitionError,
        InventoryAmbiguityError,
        InventoryInvariantError,
        OverReceiptError,
    ) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OrderServiceError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _normalize_utc_datetime(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def _apply_created_at_filters(
    query,
    model,
    created_at_from: datetime | None,
    created_at_to: datetime | None,
):
    start = _normalize_utc_datetime(created_at_from)
    end = _normalize_utc_datetime(created_at_to)
    if start is not None and end is not None and start > end:
        raise HTTPException(
            status_code=422,
            detail="created_at_from tidak boleh setelah created_at_to.",
        )
    if start is not None:
        query = query.filter(model.created_at >= start)
    if end is not None:
        query = query.filter(model.created_at <= end)
    return query


# ---------- Endpoint dasar ----------
@app.get("/")
def root():
    return {"message": "SupplyChainOps API aktif. Buka /docs untuk dokumentasi."}


@app.get("/health")
def health():
    return {"status": "ok", "service": "SupplyChainOps API"}


@app.get("/products")
def list_products(db: Session = Depends(get_db)):
    products = db.query(models.Product).all()
    return [
        {"id": p.id, "sku": p.sku, "name": p.name, "price": p.price,
         "supplier": p.supplier.name if p.supplier else None}
        for p in products
    ]


@app.get("/inventory/low-stock")
def low_stock(db: Session = Depends(get_db)):
    rows = (db.query(models.Inventory, models.Product)
            .join(models.Product)
            .filter(models.Inventory.current_stock < models.Inventory.min_stock)
            .all())
    return [
        {"warehouse": inv.warehouse, "sku": prod.sku, "name": prod.name,
         "current_stock": inv.current_stock, "min_stock": inv.min_stock}
        for inv, prod in rows
    ]
    
@app.get("/inventory")
def all_inventory(
    db: Session = Depends(get_db),
) -> list[InventoryAvailabilityResponse]:
    active_reservations = (
        db.query(
            models.InventoryReservation.inventory_id.label("inventory_id"),
            func.sum(models.InventoryReservation.qty).label(
                "active_reserved_stock"
            ),
        )
        .filter(models.InventoryReservation.status == "active")
        .group_by(models.InventoryReservation.inventory_id)
        .subquery()
    )
    rows = (
        db.query(
            models.Inventory,
            models.Product,
            models.Supplier,
            func.coalesce(
                active_reservations.c.active_reserved_stock, 0
            ).label("active_reserved_stock"),
        )
        .join(models.Product, models.Inventory.product_id == models.Product.id)
        .outerjoin(
            models.Supplier, models.Product.supplier_id == models.Supplier.id
        )
        .outerjoin(
            active_reservations,
            active_reservations.c.inventory_id == models.Inventory.id,
        )
        .order_by(models.Inventory.id)
        .all()
    )
    return [
        {
            "sku": product.sku,
            "name": product.name,
            "warehouse": inventory.warehouse,
            "current_stock": inventory.current_stock,
            "active_reserved_stock": int(reserved),
            "available_stock": inventory.current_stock - int(reserved),
            "min_stock": inventory.min_stock,
            "supplier": supplier.name if supplier else None,
        }
        for inventory, product, supplier, reserved in rows
    ]


@app.post(
    "/inventory/update",
    response_model=InventoryStockUpdateResponse,
)
def update_stock_endpoint(
    req: InventoryStockUpdateRequest,
    session_factory=Depends(get_order_service_session_factory),
):
    result = _call_order_service(
        set_inventory_stock,
        req.sku,
        req.warehouse,
        req.current_stock,
        session_factory,
    )
    return {
        "ok": True,
        "sku": result["sku"],
        "warehouse": result["warehouse"],
        "old_stock": result["old_stock"],
        "current_stock": result["new_stock"],
    }


@app.get("/orders", response_model=list[CustomerOrderResponse])
def list_customer_orders(
    status: Literal["draft", "confirmed", "shipped", "cancelled"] | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    created_at_from: datetime | None = None,
    created_at_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    query = db.query(models.CustomerOrder).options(
        selectinload(models.CustomerOrder.items)
    )
    if status is not None:
        query = query.filter(models.CustomerOrder.status == status)
    query = _apply_created_at_filters(
        query,
        models.CustomerOrder,
        created_at_from,
        created_at_to,
    )
    orders = (
        query.order_by(models.CustomerOrder.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_customer_order_response(order) for order in orders]


@app.post(
    "/orders",
    response_model=ResourceStatusResponse,
    status_code=201,
)
def create_order(
    req: CreateCustomerOrderRequest,
    session_factory=Depends(get_order_service_session_factory),
):
    order_id = _call_order_service(
        create_customer_order,
        req.customer_name,
        [item.model_dump() for item in req.items],
        session_factory,
    )
    return {"id": order_id, "status": "draft"}


@app.get("/orders/{order_id}", response_model=CustomerOrderResponse)
def get_customer_order(
    order_id: int = Path(ge=1),
    db: Session = Depends(get_db),
):
    order = (
        db.query(models.CustomerOrder)
        .options(selectinload(models.CustomerOrder.items))
        .filter(models.CustomerOrder.id == order_id)
        .one_or_none()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Customer order tidak ditemukan.")
    return _customer_order_response(order)


@app.post(
    "/orders/{order_id}/confirm",
    response_model=ResourceStatusResponse,
)
def confirm_order(
    order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(confirm_customer_order, order_id, session_factory)
    return {"id": order_id, "status": "confirmed"}


@app.post(
    "/orders/{order_id}/ship",
    response_model=ResourceStatusResponse,
)
def ship_order(
    order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(ship_customer_order, order_id, session_factory)
    return {"id": order_id, "status": "shipped"}


@app.post(
    "/orders/{order_id}/cancel",
    response_model=ResourceStatusResponse,
)
def cancel_order(
    order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(cancel_customer_order, order_id, session_factory)
    return {"id": order_id, "status": "cancelled"}


@app.get("/purchase-orders", response_model=list[PurchaseOrderResponse])
def list_purchase_orders(
    status: Literal[
        "draft", "approved", "ordered", "partially_received", "received",
        "cancelled",
    ] | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    created_at_from: datetime | None = None,
    created_at_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    query = db.query(models.PurchaseOrder).options(
        joinedload(models.PurchaseOrder.supplier),
        selectinload(models.PurchaseOrder.items),
    )
    if status is not None:
        query = query.filter(models.PurchaseOrder.status == status)
    query = _apply_created_at_filters(
        query,
        models.PurchaseOrder,
        created_at_from,
        created_at_to,
    )
    purchase_orders = (
        query.order_by(models.PurchaseOrder.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_purchase_order_response(order) for order in purchase_orders]


@app.post(
    "/purchase-orders",
    response_model=ResourceStatusResponse,
    status_code=201,
)
def create_order_for_supplier(
    req: CreatePurchaseOrderRequest,
    session_factory=Depends(get_order_service_session_factory),
):
    purchase_order_id = _call_order_service(
        create_purchase_order,
        req.supplier_id,
        [item.model_dump() for item in req.items],
        session_factory,
    )
    return {"id": purchase_order_id, "status": "draft"}


@app.get(
    "/purchase-orders/{purchase_order_id}",
    response_model=PurchaseOrderDetailResponse,
)
def get_purchase_order(
    purchase_order_id: int = Path(ge=1),
    db: Session = Depends(get_db),
):
    purchase_order = (
        db.query(models.PurchaseOrder)
        .options(
            joinedload(models.PurchaseOrder.supplier),
            selectinload(models.PurchaseOrder.items),
            selectinload(models.PurchaseOrder.receipts)
            .selectinload(models.GoodsReceipt.items)
            .joinedload(models.GoodsReceiptItem.purchase_order_item),
        )
        .filter(models.PurchaseOrder.id == purchase_order_id)
        .one_or_none()
    )
    if purchase_order is None:
        raise HTTPException(status_code=404, detail="Purchase order tidak ditemukan.")
    receipts = list(purchase_order.receipts)
    warehouses = _receipt_warehouse_map(
        db, [receipt.id for receipt in receipts]
    )
    return _purchase_order_detail_response(purchase_order, warehouses)


@app.post(
    "/purchase-orders/{purchase_order_id}/approve",
    response_model=ResourceStatusResponse,
)
def approve_order(
    purchase_order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(approve_purchase_order, purchase_order_id, session_factory)
    return {"id": purchase_order_id, "status": "approved"}


@app.post(
    "/purchase-orders/{purchase_order_id}/place",
    response_model=ResourceStatusResponse,
)
def place_order(
    purchase_order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(place_purchase_order, purchase_order_id, session_factory)
    return {"id": purchase_order_id, "status": "ordered"}


@app.post(
    "/purchase-orders/{purchase_order_id}/cancel",
    response_model=ResourceStatusResponse,
)
def cancel_order_for_supplier(
    purchase_order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(cancel_purchase_order, purchase_order_id, session_factory)
    return {"id": purchase_order_id, "status": "cancelled"}


@app.post(
    "/purchase-orders/{purchase_order_id}/receipts",
    response_model=ResourceStatusResponse,
    status_code=201,
)
def create_order_receipt(
    req: CreateGoodsReceiptRequest,
    purchase_order_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    receipt_id = _call_order_service(
        create_goods_receipt,
        purchase_order_id,
        [item.model_dump() for item in req.items],
        received_at=req.received_at,
        session_factory=session_factory,
    )
    return {"id": receipt_id, "status": "draft"}


@app.get("/goods-receipts", response_model=list[GoodsReceiptResponse])
def list_goods_receipts(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    warehouse: str | None = Query(default=None, min_length=1),
    purchase_order_id: int | None = Query(default=None, ge=1),
    status: Literal["draft", "posted", "cancelled"] | None = None,
    db: Session = Depends(get_db),
):
    query = db.query(models.GoodsReceipt).options(
        selectinload(models.GoodsReceipt.items).joinedload(
            models.GoodsReceiptItem.purchase_order_item
        )
    )
    if purchase_order_id is not None:
        query = query.filter(
            models.GoodsReceipt.purchase_order_id == purchase_order_id
        )
    if status is not None:
        query = query.filter(models.GoodsReceipt.status == status)
    normalized_warehouse = warehouse.strip() if warehouse is not None else None
    if normalized_warehouse:
        receipt_ids = (
            db.query(models.GoodsReceiptItem.goods_receipt_id)
            .join(
                models.StockMovement,
                models.StockMovement.goods_receipt_item_id
                == models.GoodsReceiptItem.id,
            )
            .join(
                models.Inventory,
                models.Inventory.id == models.StockMovement.inventory_id,
            )
            .filter(models.Inventory.warehouse == normalized_warehouse)
            .distinct()
        )
        query = query.filter(models.GoodsReceipt.id.in_(receipt_ids))
    receipts = (
        query.order_by(
            models.GoodsReceipt.created_at.desc(),
            models.GoodsReceipt.id.desc(),
        )
        .offset(offset)
        .limit(limit)
        .all()
    )
    warehouses = _receipt_warehouse_map(db, [receipt.id for receipt in receipts])
    return [
        _goods_receipt_response(receipt, warehouses.get(receipt.id))
        for receipt in receipts
    ]


@app.get("/goods-receipts/{goods_receipt_id}", response_model=GoodsReceiptResponse)
def get_goods_receipt(
    goods_receipt_id: int = Path(ge=1),
    db: Session = Depends(get_db),
):
    receipt = (
        db.query(models.GoodsReceipt)
        .options(
            selectinload(models.GoodsReceipt.items).joinedload(
                models.GoodsReceiptItem.purchase_order_item
            )
        )
        .filter(models.GoodsReceipt.id == goods_receipt_id)
        .one_or_none()
    )
    if receipt is None:
        raise HTTPException(status_code=404, detail="Goods receipt tidak ditemukan.")
    warehouses = _receipt_warehouse_map(db, [receipt.id])
    return _goods_receipt_response(receipt, warehouses.get(receipt.id))


@app.post(
    "/goods-receipts/{goods_receipt_id}/post",
    response_model=ResourceStatusResponse,
)
def post_receipt(
    req: PostGoodsReceiptRequest,
    goods_receipt_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(
        post_goods_receipt,
        goods_receipt_id,
        req.warehouse,
        session_factory,
    )
    return {"id": goods_receipt_id, "status": "posted"}


@app.post(
    "/goods-receipts/{goods_receipt_id}/cancel",
    response_model=ResourceStatusResponse,
)
def cancel_receipt(
    goods_receipt_id: int = Path(ge=1),
    session_factory=Depends(get_order_service_session_factory),
):
    _call_order_service(cancel_goods_receipt, goods_receipt_id, session_factory)
    return {"id": goods_receipt_id, "status": "cancelled"}


@app.get("/inventory/movements", response_model=list[StockMovementResponse])
def inventory_movements(
    sku: str | None = Query(default=None, min_length=1),
    warehouse: str | None = Query(default=None, min_length=1),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    query = (
        db.query(models.StockMovement, models.Inventory, models.Product)
        .join(
            models.Inventory,
            models.StockMovement.inventory_id == models.Inventory.id,
        )
        .join(models.Product, models.Inventory.product_id == models.Product.id)
    )
    if sku is not None:
        query = query.filter(models.Product.sku == sku.strip())
    if warehouse is not None:
        query = query.filter(models.Inventory.warehouse == warehouse.strip())
    rows = (
        query.order_by(
            models.StockMovement.moved_at.desc(),
            models.StockMovement.id.desc(),
        )
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [
        {
            "id": movement.id,
            "sku": product.sku,
            "warehouse": inventory.warehouse,
            "quantity": movement.quantity,
            "movement_type": movement.movement_type,
            "reason": movement.reason,
            "order_item_id": movement.order_item_id,
            "goods_receipt_item_id": movement.goods_receipt_item_id,
            "moved_at": movement.moved_at,
        }
        for movement, inventory, product in rows
    ]


def _customer_order_response(order: models.CustomerOrder):
    return {
        "id": order.id,
        "customer_name": order.customer_name,
        "status": order.status,
        "created_at": order.created_at,
        "updated_at": order.updated_at,
        "items": [
            {
                "id": item.id,
                "sku": item.sku,
                "warehouse": item.warehouse,
                "qty": item.qty,
            }
            for item in sorted(order.items, key=lambda row: row.id)
        ],
    }


def _purchase_order_response(order: models.PurchaseOrder):
    return {
        "id": order.id,
        "supplier_id": order.supplier_id,
        "supplier_name": order.supplier.name if order.supplier else None,
        "status": order.status,
        "created_at": order.created_at,
        "updated_at": order.updated_at,
        "approved_at": order.approved_at,
        "ordered_at": order.ordered_at,
        "items": [
            {
                "id": item.id,
                "sku": item.sku,
                "ordered_qty": item.ordered_qty,
                "received_qty": item.received_qty,
            }
            for item in sorted(order.items, key=lambda row: row.id)
        ],
    }


def _receipt_warehouse_map(db: Session, receipt_ids: list[int]) -> dict[int, str]:
    if not receipt_ids:
        return {}
    rows = (
        db.query(
            models.GoodsReceiptItem.goods_receipt_id,
            models.Inventory.warehouse,
        )
        .join(
            models.StockMovement,
            models.StockMovement.goods_receipt_item_id
            == models.GoodsReceiptItem.id,
        )
        .join(
            models.Inventory,
            models.Inventory.id == models.StockMovement.inventory_id,
        )
        .filter(models.GoodsReceiptItem.goods_receipt_id.in_(receipt_ids))
        .distinct()
        .all()
    )
    warehouse_by_receipt: dict[int, set[str]] = {}
    for receipt_id, warehouse in rows:
        warehouse_by_receipt.setdefault(receipt_id, set()).add(warehouse)
    ambiguous = [
        receipt_id
        for receipt_id, warehouses in warehouse_by_receipt.items()
        if len(warehouses) > 1
    ]
    if ambiguous:
        raise HTTPException(
            status_code=500,
            detail=(
                "Gudang Goods Receipt tidak dapat ditentukan dengan aman untuk "
                f"receipt: {', '.join(map(str, sorted(ambiguous)))}."
            ),
        )
    return {
        receipt_id: next(iter(warehouses))
        for receipt_id, warehouses in warehouse_by_receipt.items()
    }


def _purchase_order_detail_response(
    order: models.PurchaseOrder,
    warehouse_by_receipt: dict[int, str],
):
    response = _purchase_order_response(order)
    response["receipts"] = [
        _goods_receipt_response(receipt, warehouse_by_receipt.get(receipt.id))
        for receipt in sorted(order.receipts, key=lambda row: row.id)
    ]
    return response


def _goods_receipt_response(
    receipt: models.GoodsReceipt,
    warehouse: str | None = None,
):
    return {
        "id": receipt.id,
        "purchase_order_id": receipt.purchase_order_id,
        "warehouse": warehouse,
        "status": receipt.status,
        "received_at": receipt.received_at,
        "created_at": receipt.created_at,
        "items": [
            {
                "id": item.id,
                "purchase_order_item_id": item.purchase_order_item_id,
                "sku": item.purchase_order_item.sku,
                "qty": item.qty,
            }
            for item in sorted(receipt.items, key=lambda row: row.id)
        ],
    }


class NewItem(BaseModel):
    sku: str
    name: str
    price: float = 0
    supplier_id: int
    warehouse: str
    current_stock: int
    min_stock: int


@app.get("/suppliers")
def list_suppliers(db: Session = Depends(get_db)):
    return [{"id": s.id, "name": s.name} for s in db.query(models.Supplier).all()]


@app.post("/products")
def create_product(req: NewItem, db: Session = Depends(get_db)):
    product = db.query(models.Product).filter(models.Product.sku == req.sku).first()
    if not product:
        product = models.Product(sku=req.sku, name=req.name, price=req.price, supplier_id=req.supplier_id)
        db.add(product); db.commit(); db.refresh(product)
    exists = (db.query(models.Inventory)
              .filter(models.Inventory.product_id == product.id,
                      models.Inventory.warehouse == req.warehouse).first())
    if exists:
        return {"error": f"{req.sku} sudah ada di gudang {req.warehouse}"}
    db.add(models.Inventory(product_id=product.id, warehouse=req.warehouse,
                            current_stock=req.current_stock, min_stock=req.min_stock))
    db.commit()
    return {"ok": True, "sku": req.sku, "warehouse": req.warehouse}


@app.get("/sales/trend")
def sales_trend(days: int = 30, db: Session = Depends(get_db)):
    from datetime import date, timedelta
    since = date.today() - timedelta(days=days - 1)
    rows = (db.query(models.Sale.sold_at, func.sum(models.Sale.qty))
            .filter(models.Sale.sold_at >= since)
            .group_by(models.Sale.sold_at)
            .order_by(models.Sale.sold_at).all())
    return [{"date": str(d), "total": int(t)} for d, t in rows]

# ---------- Endpoint AGENT (inti Fase 7) ----------
@app.post("/run-task")
def run_task(req: TaskRequest):
    """Jalankan harness agent untuk satu perintah operasional."""
    result = run_harness(req.command)
    return result


@app.get("/runs", response_model=list[AgentRunHistoryResponse])
def list_agent_runs(
    status: Literal[
        "awaiting_approval",
        "completed",
        "failed",
        "incomplete",
        "rejected",
        "expired",
        "executing",
    ] | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    created_at_from: datetime | None = None,
    created_at_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    now = utc_now()
    query = db.query(models.AgentRun)
    if status == "expired":
        query = query.filter(
            or_(
                models.AgentRun.status == "expired",
                and_(
                    models.AgentRun.status == "awaiting_approval",
                    models.AgentRun.expires_at.is_not(None),
                    models.AgentRun.expires_at <= now,
                ),
            )
        )
    elif status == "awaiting_approval":
        query = query.filter(
            models.AgentRun.status == "awaiting_approval",
            or_(
                models.AgentRun.expires_at.is_(None),
                models.AgentRun.expires_at > now,
            ),
        )
    elif status is not None:
        query = query.filter(models.AgentRun.status == status)
    query = _apply_created_at_filters(
        query,
        models.AgentRun,
        created_at_from,
        created_at_to,
    )
    runs = (
        query.order_by(
            models.AgentRun.created_at.desc(),
            models.AgentRun.run_id.desc(),
        )
        .offset(offset)
        .limit(limit)
        .all()
    )
    response = []
    for run in runs:
        try:
            trace = json.loads(run.trace_json)
        except (json.JSONDecodeError, TypeError) as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Trace tersimpan untuk run {run.run_id} tidak valid.",
            ) from exc
        if not isinstance(trace, list):
            raise HTTPException(
                status_code=500,
                detail=f"Trace tersimpan untuk run {run.run_id} bukan daftar langkah.",
            )
        effective_status = run.status
        if (
            run.status == "awaiting_approval"
            and run.expires_at is not None
            and run.expires_at <= now
        ):
            effective_status = "expired"
        response.append({
            "run_id": run.run_id,
            "task": run.task,
            "status": effective_status,
            "created_at": run.created_at,
            "updated_at": run.updated_at,
            "trace_step_count": len(trace),
        })
    return response


@app.get("/runs/{run_id}")
def get_run_status(run_id: str):
    try:
        return get_run_approval(run_id)
    except ApprovalStateError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=exc.payload
        ) from exc


@app.post("/runs/{run_id}/approval")
def decide_run_approval(run_id: str, req: ApprovalDecision):
    try:
        result = resolve_run_approval(
            run_id,
            req.decision,
            tool_registry=TOOLS_BY_NAME,
        )
    except ApprovalStateError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=exc.payload
        ) from exc
    return result


@app.get("/logs")
def get_logs(limit: int = 50, run_id: str | None = None,
             db: Session = Depends(get_db)):
    """Ambil jejak eksekusi terbaru dari tabel execution_logs."""
    query = db.query(models.ExecutionLog)
    if run_id:
        query = query.filter(models.ExecutionLog.run_id == run_id)
    logs = (query
            .order_by(models.ExecutionLog.id.desc())
            .limit(limit).all())
    return [
        {"id": l.id, "run_id": l.run_id, "status": l.status,
         "task": l.task, "step_no": l.step_no,
         "tool_name": l.tool_name, "input": l.input_json,
         "output": l.output_json, "created_at": str(l.created_at)}
        for l in logs
    ]