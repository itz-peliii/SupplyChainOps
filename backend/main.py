from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func
from typing import Literal

from approval_service import (
    ApprovalStateError,
    get_run_approval,
    resolve_run_approval,
)
from database import get_db
from harness import run_harness
import models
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
def all_inventory(db: Session = Depends(get_db)):
    rows = (db.query(models.Inventory, models.Product, models.Supplier)
            .join(models.Product, models.Inventory.product_id == models.Product.id)
            .join(models.Supplier, models.Product.supplier_id == models.Supplier.id)
            .all())
    return [
        {"sku": p.sku, "name": p.name, "warehouse": inv.warehouse,
         "current_stock": inv.current_stock, "min_stock": inv.min_stock,
         "supplier": s.name}
        for inv, p, s in rows
    ]

class StockUpdate(BaseModel):
    sku: str
    warehouse: str
    current_stock: int


@app.post("/inventory/update")
def update_stock_endpoint(req: StockUpdate, db: Session = Depends(get_db)):
    product = db.query(models.Product).filter(models.Product.sku == req.sku).first()
    if not product:
        return {"error": f"Produk {req.sku} tidak ditemukan"}
    inv = (db.query(models.Inventory)
           .filter(models.Inventory.product_id == product.id,
                   models.Inventory.warehouse == req.warehouse).first())
    if not inv:
        return {"error": f"Stok {req.sku} di gudang {req.warehouse} tidak ditemukan"}
    inv.current_stock = req.current_stock
    db.commit()
    return {"ok": True, "sku": req.sku, "warehouse": req.warehouse, "current_stock": req.current_stock}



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
            TOOLS_BY_NAME["update_stock"].handler,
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