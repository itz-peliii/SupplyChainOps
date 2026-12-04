import json
from tools import (query_inventory, get_sales_average,
                   calculate_restock, create_purchase_order)

print("1) query_inventory('Surabaya', low_stock_only=True):")
low = query_inventory("Surabaya", True)
print(json.dumps(low, indent=2, ensure_ascii=False))

print("\n2) get_sales_average('BRG-001', 'Surabaya', 30):")
avg = get_sales_average("BRG-001", "Surabaya", 30)
print(avg)

print("\n3) calculate_restock(avg, lead_time=5, current_stock=40):")
calc = calculate_restock(avg["avg_daily_sales"], 5, 40)
print(calc)

print("\n4) create_purchase_order:")
po = create_purchase_order(
    "PT Sumber Makmur",
    [{"sku": "BRG-001", "name": "Air Mineral 600ml", "qty": calc["qty_to_order"]}],
)
print(json.dumps(po, indent=2, ensure_ascii=False))