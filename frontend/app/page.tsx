"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type Inv = { sku: string; name: string; warehouse: string; current_stock: number; min_stock: number; supplier: string };
type Product = { id: number; sku: string; name: string; price: number; supplier: string | null };

export default function Dashboard() {
  const [inventory, setInventory] = useState<Inv[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [wh, setWh] = useState("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState("");
  const [newStock, setNewStock] = useState("");
  const [saving, setSaving] = useState<"" | "saving" | "ok" | "error">("");

  const load = useCallback(() => {
    fetch(`${API}/inventory`).then((r) => r.json()).then(setInventory).catch(() => {});
    fetch(`${API}/products`).then((r) => r.json()).then(setProducts).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  const low = inventory.filter((i) => i.current_stock < i.min_stock);
  const suppliers = new Set(products.map((p) => p.supplier).filter(Boolean)).size;
  const unitsShort = low.reduce((a, i) => a + (i.min_stock - i.current_stock), 0);

  const warehouses = useMemo(() => {
    const map: Record<string, { total: number; low: number }> = {};
    inventory.forEach((i) => {
      map[i.warehouse] = map[i.warehouse] || { total: 0, low: 0 };
      map[i.warehouse].total++;
      if (i.current_stock < i.min_stock) map[i.warehouse].low++;
    });
    return Object.entries(map);
  }, [inventory]);

  const rows = inventory.filter(
    (i) => (wh === "all" || i.warehouse === wh) &&
      (!q || `${i.sku} ${i.name}`.toLowerCase().includes(q.toLowerCase()))
  );
  const maxLow = Math.max(1, ...warehouses.map(([, v]) => v.low));

  async function saveStock() {
    if (!sel || newStock === "") return;
    const [sku, warehouse] = sel.split("|");
    setSaving("saving");
    try {
      const r = await fetch(`${API}/inventory/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku, warehouse, current_stock: Number(newStock) }),
      });
      if (!r.ok) throw new Error();
      setNewStock(""); setSaving("ok"); load();
      setTimeout(() => setSaving(""), 2000);
    } catch {
      setSaving("error");
    }
  }

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <Kpi label="Total Produk" value={products.length} icon="inventory_2" />
        <Kpi label="Perlu Restock" value={low.length} icon="warning" danger sub={`${low.length} SKU di bawah minimum`} />
        <Kpi label="Supplier Aktif" value={suppliers} icon="local_shipping" />
        <Kpi label="Kekurangan Unit" value={unitsShort} icon="production_quantity_limits" />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {warehouses.map(([name, v]) => {
          const status = v.low === 0 ? "Healthy" : v.low >= 3 ? "Critical" : "Attention";
          const tone = v.low === 0 ? "success" : "error";
          return (
            <article key={name} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-center text-brand-indigo dark:text-dark-primary">
                    <span className="material-symbols-outlined text-[22px]" aria-hidden>warehouse</span>
                  </div>
                  <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">{name}</h2>
                </div>
                <Badge tone={tone as "success" | "error"}>{status}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-4 pt-3 mt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div>
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Total SKU</p>
                  <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mt-0.5">{v.total}</p>
                </div>
                <div>
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Low-Stock SKU</p>
                  <p className={`font-title text-title-md mt-0.5 ${v.low ? "text-light-error dark:text-dark-error" : "text-light-on-surface dark:text-dark-on-surface"}`}>{v.low}</p>
                </div>
              </div>
            </article>
          );
        })}
      </section>

            {/* UPDATE STOK */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-md bg-brand-indigo/10 flex items-center justify-center text-brand-indigo dark:text-dark-primary shrink-0">
            <span className="material-symbols-outlined text-[20px]" aria-hidden>edit_note</span>
          </div>
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Update Stok</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-3 items-end">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Barang</span>
            <select value={sel} onChange={(e) => setSel(e.target.value)} className="w-full px-3 py-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo">
              <option value="">— pilih barang —</option>
              {inventory.map((i, idx) => (
                <option key={idx} value={`${i.sku}|${i.warehouse}`}>{i.sku} · {i.name} ({i.warehouse}) — stok {i.current_stock}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Stok baru</span>
            <input type="number" value={newStock} onChange={(e) => setNewStock(e.target.value)} placeholder="0" className="w-32 px-3 py-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo" />
          </label>
          <button onClick={saveStock} disabled={saving === "saving" || !sel || newStock === ""} className="h-[42px] px-5 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-md hover:opacity-90 disabled:opacity-50">
            {saving === "saving" ? "Menyimpan…" : "Simpan"}
          </button>
        </div>
        {saving === "ok" && <p className="mt-3 font-label text-label-md text-success">✓ Stok berhasil diperbarui</p>}
        {saving === "error" && <p className="mt-3 font-label text-light-error dark:text-dark-error text-label-md">Gagal menyimpan.</p>}
      </section>

      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-4">Barang Perlu Restock per Gudang</h2>
        <div className="flex flex-col gap-3">
          {warehouses.map(([name, v]) => (
            <div key={name} className="flex items-center gap-3">
              <span className="w-24 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{name}</span>
              <div className="flex-1 h-5 rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden">
                <div className="h-full bg-gradient-to-r from-brand-indigo to-brand-violet rounded-full" style={{ width: `${(v.low / maxLow) * 100}%` }} />
              </div>
              <span className="w-8 text-right font-title text-title-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">{v.low}</span>
            </div>
          ))}
          {warehouses.length === 0 && <p className="text-body-sm text-light-on-surface-variant">Memuat data…</p>}
        </div>
      </section>

      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg shadow-sm overflow-hidden">
        <div className="p-5 border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Real-Time Inventory</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">SKU di bawah stok minimum ditandai untuk restock otomatis</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select value={wh} onChange={(e) => setWh(e.target.value)} className="px-3 py-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo">
              <option value="all">Semua Gudang</option>
              {warehouses.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </select>
            <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder="Filter SKU / produk..." className="w-56 px-3 py-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo" />
          </div>
        </div>
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-light-surface-container-low dark:bg-dark-surface-container-low">
              <tr>
                {["SKU", "Produk", "Gudang", "Stok", "Min", "Supplier", "Status"].map((h) => (
                  <th key={h} className="px-4 py-3 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {rows.map((i, idx) => {
                const isLow = i.current_stock < i.min_stock;
                return (
                  <tr key={idx} className={isLow ? "bg-light-error-container/30 dark:bg-dark-error-container/20" : "hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"}>
                    <td className="px-4 py-3 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">{i.sku}</td>
                    <td className="px-4 py-3 font-body text-body-md font-medium text-light-on-surface dark:text-dark-on-surface">{i.name}</td>
                    <td className="px-4 py-3 font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{i.warehouse}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className={`font-body text-body-md tabular-nums font-semibold w-10 ${isLow ? "text-light-error dark:text-dark-error" : "text-light-on-surface dark:text-dark-on-surface"}`}>{i.current_stock}</span>
                        <div className="w-20 h-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden">
                          <div className={`h-full rounded-full ${isLow ? "bg-light-error dark:bg-dark-error" : "bg-success"}`} style={{ width: `${Math.min(100, (i.current_stock / i.min_stock) * 100)}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-body text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">{i.min_stock}</td>
                    <td className="px-4 py-3 font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{i.supplier}</td>
                    <td className="px-4 py-3"><Badge tone={isLow ? "error" : "success"}>{isLow ? "Low Stock" : "In Stock"}</Badge></td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">Tidak ada data.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Kpi({ label, value, icon, danger, sub }: { label: string; value: number; icon: string; danger?: boolean; sub?: string }) {
  return (
    <article className={`h-full bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border rounded-lg p-5 shadow-sm flex flex-col justify-between gap-3 ${danger ? "border-light-error/30 dark:border-dark-error/30" : "border-light-outline-variant dark:border-dark-outline-variant"}`}>
      <header className="flex items-center justify-between gap-2">
        <h2 className={`font-title text-title-sm ${danger ? "text-light-error dark:text-dark-error" : "text-light-on-surface-variant dark:text-dark-on-surface-variant"}`}>{label}</h2>
        <span className={`material-symbols-outlined text-[20px] ${danger ? "text-light-error dark:text-dark-error" : "text-brand-indigo dark:text-dark-primary"}`} aria-hidden>{icon}</span>
      </header>
      <div>
        <p className={`font-display text-display-lg tabular-nums ${danger ? "text-light-error dark:text-dark-error" : "text-light-on-surface dark:text-dark-on-surface"}`}>{value}</p>
        {sub && <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">{sub}</p>}
      </div>
    </article>
  );
}

function Badge({ tone, children }: { tone: "success" | "error"; children: React.ReactNode }) {
  const cls = tone === "success" ? "bg-success-container text-on-success-container" : "bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container";
  const dot = tone === "success" ? "bg-success" : "bg-light-error dark:bg-dark-error";
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} aria-hidden></span>
      <span className="font-label text-label-md">{children}</span>
    </span>
  );
}