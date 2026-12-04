from database import SessionLocal
import models

db = SessionLocal()
print("Jumlah produk:", db.query(models.Product).count())
print("\nBarang di bawah minimum (perlu restock):")
rows = (db.query(models.Inventory, models.Product)
          .join(models.Product)
          .filter(models.Inventory.current_stock < models.Inventory.min_stock)
          .all())
for inv, prod in rows:
    print(f"  {inv.warehouse:9} {prod.sku} {prod.name:18} "
          f"stok={inv.current_stock} / min={inv.min_stock}")
db.close()