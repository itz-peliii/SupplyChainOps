import json
from harness import run_harness

task = ("Analisis stok yang di bawah minimum di gudang Surabaya, "
        "hitung jumlah restock berdasarkan rata-rata penjualan 30 hari terakhir, "
        "lalu buatkan draf Purchase Order untuk supplier yang sesuai.")

result = run_harness(task)

print("=== JAWABAN AKHIR ===")
print(result["answer"])

print("\n=== DRAF PURCHASE ORDER ===")
print(json.dumps(result["purchase_orders"], indent=2, ensure_ascii=False))

print("\n=== TRACE (langkah demi langkah) ===")
for s in result["trace"]:
    print(json.dumps(s, indent=2, ensure_ascii=False))
    print("-" * 50)