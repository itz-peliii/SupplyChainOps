from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from pydantic import BaseModel

from database import get_db
from agent import run_agent
import models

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
    command: str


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

# ---------- Endpoint AGENT (inti Fase 7) ----------
@app.post("/run-task")
def run_task(req: TaskRequest):
    """Jalankan agent untuk satu perintah operasional."""
    result = run_agent(req.command)
    return result


@app.get("/logs")
def get_logs(limit: int = 50, db: Session = Depends(get_db)):
    """Ambil jejak eksekusi terbaru dari tabel execution_logs."""
    logs = (db.query(models.ExecutionLog)
            .order_by(models.ExecutionLog.id.desc())
            .limit(limit).all())
    return [
        {"id": l.id, "task": l.task, "step_no": l.step_no,
         "tool_name": l.tool_name, "input": l.input_json,
         "output": l.output_json, "created_at": str(l.created_at)}
        for l in logs
    ]