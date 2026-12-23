"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type Inv = {
  sku: string;
  name: string;
  warehouse: string;
  current_stock: number;
  active_reserved_stock: number;
  available_stock: number;
  min_stock: number;
  supplier: string | null;
};
type Product = { id: number; sku: string; name: string; price: number; supplier: string | null };
type Supplier = { id: number; name: string };
type Trend = { date: string; total: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInventoryRow(value: unknown): value is Inv {
  return (
    isRecord(value) &&
    typeof value.sku === "string" &&
    typeof value.name === "string" &&
    typeof value.warehouse === "string" &&
    typeof value.current_stock === "number" &&
    typeof value.active_reserved_stock === "number" &&
    typeof value.available_stock === "number" &&
    typeof value.min_stock === "number" &&
    (typeof value.supplier === "string" || value.supplier === null)
  );
}

function inventoryErrorMessage(payload: unknown, status: number): string {
  if (isRecord(payload)) {
    if (typeof payload.detail === "string") return payload.detail;
    if (isRecord(payload.detail) && typeof payload.detail.error === "string") {
      return payload.detail.error;
    }
  }
  return `Gagal memuat stok dari API (HTTP ${status}).`;
}

export default function Dashboard() {
  const [inventory, setInventory] = useState<Inv[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [inventoryError, setInventoryError] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [trend, setTrend] = useState<Trend[]>([]);
  const [wh, setWh] = useState("all");
  const [q, setQ] = useState("");

  const [sel, setSel] = useState("");
  const [newStock, setNewStock] = useState("");
  const [saving, setSaving] = useState<"" | "saving" | "ok" | "error">("");

  const blank = { sku: "", name: "", price: "", supplier_id: "", warehouse: "", current_stock: "", min_stock: "" };
  const [ni, setNi] = useState(blank);
  const [adding, setAdding] = useState<"" | "saving" | "ok" | "error">("");
  const [addMsg, setAddMsg] = useState("");

  const load = useCallback(() => {
    fetch(`${API}/inventory`)
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(inventoryErrorMessage(payload, response.status));
        }
        if (!Array.isArray(payload) || !payload.every(isInventoryRow)) {
          throw new Error("Response stok dari API tidak valid.");
        }
        setInventory(payload);
      })
      .catch((error: unknown) => {
        setInventoryError(
          error instanceof Error ? error.message : "Gagal memuat stok.",
        );
      })
      .finally(() => setInventoryLoading(false));
    fetch(`${API}/products`).then((r) => r.json()).then(setProducts).catch(() => {});
    fetch(`${API}/suppliers`).then((r) => r.json()).then(setSuppliers).catch(() => {});
    fetch(`${API}/sales/trend`).then((r) => r.json()).then(setTrend).catch(() => {});
  }, []);
  const reload = useCallback(() => {
    setInventoryLoading(true);
    setInventoryError("");
    load();
  }, [load]);
  useEffect(() => { load(); }, [load]);

  const low = inventory.filter((i) => i.current_stock < i.min_stock);
  const supplierCount = new Set(products.map((p) => p.supplier).filter(Boolean)).size;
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

  async function saveStock() {
    if (!sel || newStock === "") return;
    const [sku, warehouse] = sel.split("|");
    setSaving("saving");
    try {
      const r = await fetch(`${API}/inventory/update`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku, warehouse, current_stock: Number(newStock) }),
      });
      if (!r.ok) throw new Error();
      setNewStock(""); setSel(""); setSaving("ok"); reload();
      setTimeout(() => setSaving(""), 2000);
    } catch { setSaving("error"); }
  }

  async function addItem() {
    if (!ni.sku || !ni.name || !ni.supplier_id || !ni.warehouse || ni.current_stock === "" || ni.min_stock === "") return;
    setAdding("saving"); setAddMsg("");
    try {
      const r = await fetch(`${API}/products`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: ni.sku, name: ni.name, price: Number(ni.price || 0),
          supplier_id: Number(ni.supplier_id), warehouse: ni.warehouse,
          current_stock: Number(ni.current_stock), min_stock: Number(ni.min_stock),
        }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "Gagal menambah barang");
      setNi(blank); setAdding("ok"); reload();
      setTimeout(() => setAdding(""), 2500);
    } catch (e) {
      setAdding("error"); setAddMsg(e instanceof Error ? e.message : "Gagal");
    }
  }

  const inputCls = "w-full px-3 py-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo";
  const lblCls = "font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant";

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      {/* KPI */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <Kpi label="Total Produk" value={products.length} icon="inventory_2" />
        <Kpi label="Perlu Restock" value={low.length} icon="warning" danger sub={`${low.length} SKU di bawah minimum`} />
        <Kpi label="Supplier Aktif" value={supplierCount} icon="local_shipping" />
        <Kpi label="Kekurangan Unit" value={unitsShort} icon="production_quantity_limits" />
      </section>

      {/* Warehouse status */}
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
                <div><p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Total SKU</p><p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mt-0.5">{v.total}</p></div>
                <div><p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Low-Stock SKU</p><p className={`font-title text-title-md mt-0.5 ${v.low ? "text-light-error dark:text-dark-error" : "text-light-on-surface dark:text-dark-on-surface"}`}>{v.low}</p></div>
              </div>
            </article>
          );
        })}
      </section>

      {/* CHARTS */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-2">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Stok vs Minimum</h2>
            <div className="flex items-center gap-3 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-brand-indigo"></span>Stok</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-light-surface-container-high dark:bg-dark-surface-container-highest"></span>Min</span>
            </div>
          </div>
          <StockBars items={inventory} loading={inventoryLoading} />
        </article>

        <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-2">Tren Penjualan 30 Hari</h2>
          <LineChart data={trend} />
        </article>
      </section>

      {/* UPDATE STOK */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-md bg-brand-indigo/10 flex items-center justify-center text-brand-indigo dark:text-dark-primary shrink-0"><span className="material-symbols-outlined text-[20px]" aria-hidden>edit_note</span></div>
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Update Stok</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-3 items-end">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className={lblCls}>Barang</span>
            <select value={sel} onChange={(e) => setSel(e.target.value)} className={inputCls}>
              <option value="">— pilih barang —</option>
              {inventory.map((i, idx) => <option key={idx} value={`${i.sku}|${i.warehouse}`}>{i.sku} · {i.name} ({i.warehouse}) — stok {i.current_stock}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className={lblCls}>Stok baru</span><input type="number" value={newStock} onChange={(e) => setNewStock(e.target.value)} placeholder="0" className={`${inputCls} w-32`} /></label>
          <button onClick={saveStock} disabled={saving === "saving" || !sel || newStock === ""} className="h-[42px] px-5 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-md hover:opacity-90 disabled:opacity-50">{saving === "saving" ? "Menyimpan…" : "Simpan"}</button>
        </div>
        {saving === "ok" && <p className="mt-3 font-label text-label-md text-success">✓ Stok berhasil diperbarui</p>}
        {saving === "error" && <p className="mt-3 font-label text-label-md text-light-error dark:text-dark-error">Gagal menyimpan.</p>}
      </section>

      {/* TAMBAH BARANG */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-md bg-brand-indigo/10 flex items-center justify-center text-brand-indigo dark:text-dark-primary shrink-0"><span className="material-symbols-outlined text-[20px]" aria-hidden>add_box</span></div>
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Tambah Barang</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1.5"><span className={lblCls}>SKU</span><input value={ni.sku} onChange={(e) => setNi({ ...ni, sku: e.target.value })} placeholder="BRG-006" className={inputCls} /></label>
          <label className="flex flex-col gap-1.5"><span className={lblCls}>Nama Barang</span><input value={ni.name} onChange={(e) => setNi({ ...ni, name: e.target.value })} placeholder="Teh Kotak 250ml" className={inputCls} /></label>
          <label className="flex flex-col gap-1.5"><span className={lblCls}>Harga</span><input type="number" value={ni.price} onChange={(e) => setNi({ ...ni, price: e.target.value })} placeholder="5000" className={inputCls} /></label>
          <label className="flex flex-col gap-1.5">
            <span className={lblCls}>Supplier</span>
            <select value={ni.supplier_id} onChange={(e) => setNi({ ...ni, supplier_id: e.target.value })} className={inputCls}>
              <option value="">— pilih supplier —</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className={lblCls}>Gudang</span><input value={ni.warehouse} onChange={(e) => setNi({ ...ni, warehouse: e.target.value })} placeholder="Surabaya / gudang baru" className={inputCls} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5"><span className={lblCls}>Stok awal</span><input type="number" value={ni.current_stock} onChange={(e) => setNi({ ...ni, current_stock: e.target.value })} placeholder="0" className={inputCls} /></label>
            <label className="flex flex-col gap-1.5"><span className={lblCls}>Stok minimum</span><input type="number" value={ni.min_stock} onChange={(e) => setNi({ ...ni, min_stock: e.target.value })} placeholder="0" className={inputCls} /></label>
          </div>
        </div>
        <div className="flex items-center gap-3 mt-4">
          <button onClick={addItem} disabled={adding === "saving"} className="px-5 py-2 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-md hover:opacity-90 disabled:opacity-50">{adding === "saving" ? "Menyimpan…" : "Tambah Barang"}</button>
          {adding === "ok" && <span className="font-label text-label-md text-success">✓ Barang ditambahkan</span>}
          {adding === "error" && <span className="font-label text-label-md text-light-error dark:text-dark-error">{addMsg}</span>}
        </div>
      </section>

      {/* TABLE */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg shadow-sm overflow-hidden">
        <div className="p-5 border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Real-Time Inventory</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">SKU di bawah stok minimum ditandai untuk restock otomatis</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select value={wh} onChange={(e) => setWh(e.target.value)} className={`${inputCls} w-auto`}>
              <option value="all">Semua Gudang</option>
              {warehouses.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </select>
            <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder="Filter SKU / produk..." className={`${inputCls} w-56`} />
          </div>
        </div>
        {inventoryError && (
          <div
            className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-light-error dark:text-dark-error"
            role="alert"
          >
            <p className="font-body text-body-sm">{inventoryError}</p>
            <button
              onClick={reload}
              disabled={inventoryLoading}
              className="rounded-md border border-current px-3 py-1.5 font-label text-label-md disabled:opacity-50"
            >
              {inventoryLoading ? "Memuat…" : "Coba lagi"}
            </button>
          </div>
        )}
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-light-surface-container-low dark:bg-dark-surface-container-low">
              <tr>{["SKU", "Produk", "Gudang", "Stok", "Min", "Supplier", "Status"].map((h) => <th key={h} className="px-4 py-3 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{h}</th>)}</tr>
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
                        <div className="w-20 h-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden"><div className={`h-full rounded-full ${isLow ? "bg-light-error dark:bg-dark-error" : "bg-success"}`} style={{ width: `${Math.min(100, (i.current_stock / i.min_stock) * 100)}%` }} /></div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-body text-body-md tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">{i.min_stock}</td>
                    <td className="px-4 py-3 font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{i.supplier}</td>
                    <td className="px-4 py-3"><Badge tone={isLow ? "error" : "success"}>{isLow ? "Low Stock" : "In Stock"}</Badge></td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">{inventoryLoading ? "Memuat stok…" : inventoryError ? "Stok gagal dimuat." : "Tidak ada data."}</td></tr>}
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
      <div><p className={`font-display text-display-lg tabular-nums ${danger ? "text-light-error dark:text-dark-error" : "text-light-on-surface dark:text-dark-on-surface"}`}>{value}</p>{sub && <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">{sub}</p>}</div>
    </article>
  );
}

function Badge({ tone, children }: { tone: "success" | "error"; children: React.ReactNode }) {
  const cls = tone === "success" ? "bg-success-container text-on-success-container" : "bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container";
  const dot = tone === "success" ? "bg-success" : "bg-light-error dark:bg-dark-error";
  return <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${cls}`}><span className={`w-1.5 h-1.5 rounded-full ${dot}`} aria-hidden></span><span className="font-label text-label-md">{children}</span></span>;
}

function StockBars({ items, loading }: { items: Inv[]; loading: boolean }) {
  if (!items.length) return <p className="font-body text-body-sm text-light-on-surface-variant py-10 text-center">{loading ? "Memuat stok…" : "Belum ada data stok."}</p>;
  const max = Math.max(...items.map((i) => Math.max(i.current_stock, i.min_stock)), 1);
  return (
    <div className="flex items-end gap-3 h-44 pt-2">
      {items.map((i, idx) => (
        <div key={idx} className="flex-1 flex flex-col items-center gap-2 min-w-0 h-full justify-end">
          <div className="w-full flex items-end justify-center gap-1 flex-1">
            <div className="w-3 rounded-t bg-gradient-to-t from-brand-indigo to-brand-violet" style={{ height: `${(i.current_stock / max) * 100}%` }} title={`Stok ${i.current_stock}`} />
            <div className="w-3 rounded-t bg-light-surface-container-high dark:bg-dark-surface-container-highest" style={{ height: `${(i.min_stock / max) * 100}%` }} title={`Min ${i.min_stock}`} />
          </div>
          <span className="font-mono text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate w-full text-center">{i.sku}</span>
        </div>
      ))}
    </div>
  );
}

function LineChart({ data }: { data: Trend[] }) {
  if (!data.length) return <p className="font-body text-body-sm text-light-on-surface-variant py-10 text-center">Memuat…</p>;
  const max = Math.max(...data.map((d) => d.total), 1);
  const n = data.length;
  const X = (i: number) => 40 + i * (460 / Math.max(1, n - 1));
  const Y = (v: number) => 150 - (v / max) * 120;
  const line = data.map((d, i) => `${X(i)},${Y(d.total)}`).join(" ");
  const area = `40,150 ${line} ${X(n - 1)},150`;
  return (
    <svg viewBox="0 0 520 180" className="w-full h-44" role="img" aria-label="Tren penjualan 30 hari">
      <defs>
        <linearGradient id="ln" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#4F46E5" /><stop offset="100%" stopColor="#7C3AED" /></linearGradient>
        <linearGradient id="ar" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4F46E5" stopOpacity="0.2" /><stop offset="100%" stopColor="#7C3AED" stopOpacity="0" /></linearGradient>
      </defs>
      <line x1="40" y1="30" x2="500" y2="30" className="stroke-light-outline-variant dark:stroke-dark-outline-variant" strokeDasharray="3 3" />
      <line x1="40" y1="90" x2="500" y2="90" className="stroke-light-outline-variant dark:stroke-dark-outline-variant" strokeDasharray="3 3" />
      <line x1="40" y1="150" x2="500" y2="150" className="stroke-light-outline-variant dark:stroke-dark-outline-variant" />
      <polygon points={area} fill="url(#ar)" />
      <polyline points={line} fill="none" stroke="url(#ln)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={X(n - 1)} cy={Y(data[n - 1].total)} r="4" fill="#7C3AED" />
      <text x="40" y="170" className="fill-light-on-surface-variant dark:fill-dark-on-surface-variant" fontSize="10">{data[0].date.slice(5)}</text>
      <text x="470" y="170" className="fill-light-on-surface-variant dark:fill-dark-on-surface-variant" fontSize="10">{data[n - 1].date.slice(5)}</text>
    </svg>
  );
}