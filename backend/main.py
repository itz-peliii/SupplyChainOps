from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from database import get_db
import models

app = FastAPI(title="SupplyChainOps API")

# Izinkan frontend (Next.js di port 3000) mengakses API ini nanti
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Endpoint 1: cek server hidup ---
@app.get("/health")
def health():
    return {"status": "ok", "service": "SupplyChainOps API"}


# --- Endpoint 2: daftar semua produk ---
@app.get("/products")
def list_products(db: Session = Depends(get_db)):
    products = db.query(models.Product).all()
    return [
        {
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "price": p.price,
            "supplier": p.supplier.name if p.supplier else None,
        }
        for p in products
    ]


# --- Endpoint 3: barang di bawah stok minimum ---
@app.get("/inventory/low-stock")
def low_stock(db: Session = Depends(get_db)):
    rows = (
        db.query(models.Inventory, models.Product)
        .join(models.Product)
        .filter(models.Inventory.current_stock < models.Inventory.min_stock)
        .all()
    )
    return [
        {
            "warehouse": inv.warehouse,
            "sku": prod.sku,
            "name": prod.name,
            "current_stock": inv.current_stock,
            "min_stock": inv.min_stock,
        }
        for inv, prod in rows
    ]