"use client";

import { useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const TOOLS = [
  { name: "query_inventory", icon: "database", desc: "Ambil data stok per gudang dari database (bisa filter low-stock).", sig: "query_inventory(warehouse, low_stock_only)" },
  { name: "get_sales_average", icon: "trending_up", desc: "Hitung rata-rata penjualan harian N hari terakhir.", sig: "get_sales_average(sku, warehouse, days)" },
  { name: "calculate_restock", icon: "calculate", desc: "Hitung safety stock, reorder point, jumlah pesan (deterministik).", sig: "calculate_restock(avg_daily_sales, lead_time_days, current_stock)" },
  { name: "create_purchase_order", icon: "receipt_long", desc: "Susun draf Purchase Order untuk supplier.", sig: "create_purchase_order(supplier_name, items)" },
];

export default function ToolRegistry() {
  const [testResult, setTestResult] = useState("");
  const [testing, setTesting] = useState(false);

  async function testDbTool() {
    setTesting(true); setTestResult("");
    try {
      const r = await fetch(`${API}/inventory/low-stock`);
      setTestResult(JSON.stringify(await r.json(), null, 2));
    } catch { setTestResult("Gagal memanggil backend."); }
    finally { setTesting(false); }
  }

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {TOOLS.map((t) => (
          <article key={t.name} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-md bg-brand-indigo/10 flex items-center justify-center text-brand-indigo dark:text-dark-primary">
                <span className="material-symbols-outlined text-[22px]" aria-hidden>{t.icon}</span>
              </div>
              <div>
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface font-mono">{t.name}</h2>
                <span className="inline-flex items-center gap-1.5 mt-1 px-2 py-0.5 rounded-full bg-success-container text-on-success-container">
                  <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden></span>
                  <span className="font-label text-label-sm">Active</span>
                </span>
              </div>
            </div>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{t.desc}</p>
            <code className="font-mono text-mono-sm bg-light-surface-container-low dark:bg-dark-surface-container rounded-md px-2.5 py-1.5 text-light-on-surface dark:text-dark-on-surface overflow-x-auto">{t.sig}</code>
          </article>
        ))}
      </section>

      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Uji Tool: query_inventory</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Memanggil endpoint low-stock langsung ke backend.</p>
          </div>
          <button onClick={testDbTool} disabled={testing} className="px-4 py-2 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-md hover:opacity-90 disabled:opacity-50">{testing ? "Menguji…" : "Test Tool"}</button>
        </div>
        {testResult && <pre className="font-mono text-mono-sm bg-light-surface-container-low dark:bg-dark-surface-container rounded-md p-3 max-h-80 overflow-auto whitespace-pre-wrap text-light-on-surface dark:text-dark-on-surface">{testResult}</pre>}
      </section>
    </div>
  );
}