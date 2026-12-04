import random
from datetime import date, timedelta
from database import engine, SessionLocal, Base
import models

random.seed(42)  # supaya data yang dihasilkan selalu sama (bisa diulang)


def seed():
    # Hapus & buat ulang semua tabel (bersih tiap kali seed)
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    db = SessionLocal()

    # --- Suppliers ---
    s1 = models.Supplier(name="PT Sumber Makmur", lead_time_days=5,
                         contact="sales@sumbermakmur.co.id")
    s2 = models.Supplier(name="CV Logistik Jaya", lead_time_days=10,
                         contact="order@logistikjaya.co.id")
    db.add_all([s1, s2])
    db.commit()

    # --- Products ---  (sku, nama, harga, supplier)
    data_produk = [
        ("BRG-001", "Air Mineral 600ml", 3000,  s1.id),
        ("BRG-002", "Kopi Sachet 25g",   1500,  s1.id),
        ("BRG-003", "Minyak Goreng 1L",  18000, s2.id),
        ("BRG-004", "Beras 5kg",         65000, s2.id),
        ("BRG-005", "Gula Pasir 1kg",    14000, s1.id),
    ]
    produk = {}
    for sku, nama, harga, sup in data_produk:
        p = models.Product(sku=sku, name=nama, price=harga, supplier_id=sup)
        db.add(p)
        produk[sku] = p
    db.commit()

    # --- Inventory ---  (sku, gudang, stok_sekarang, stok_minimum)
    data_stok = [
        ("BRG-001", "Surabaya", 40,  120),   # low
        ("BRG-002", "Surabaya", 15,  80),    # low
        ("BRG-003", "Surabaya", 200, 60),    # aman
        ("BRG-004", "Surabaya", 10,  30),    # low
        ("BRG-005", "Surabaya", 150, 50),    # aman
        ("BRG-001", "Jakarta",  300, 120),   # aman
        ("BRG-003", "Jakarta",  25,  60),    # low
    ]
    for sku, gudang, cur, mn in data_stok:
        db.add(models.Inventory(product_id=produk[sku].id, warehouse=gudang,
                                current_stock=cur, min_stock=mn))
    db.commit()

    # --- Sales --- penjualan acak 40 hari terakhir utk tiap stok
    today = date.today()
    for sku, gudang, *_ in data_stok:
        for d in range(40):
            tgl = today - timedelta(days=d)
            db.add(models.Sale(product_id=produk[sku].id, warehouse=gudang,
                               qty=random.randint(5, 20), sold_at=tgl))
    db.commit()

    db.close()
    print("Seed selesai: 2 supplier, 5 produk, 7 baris stok, data penjualan 40 hari.")


if __name__ == "__main__":
    seed()