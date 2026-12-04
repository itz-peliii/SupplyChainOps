"use client";

import { useState, useEffect } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type POItem = { sku: string; name: string; qty: number };
type PurchaseOrder = {
  po_number: string; supplier: string; created_at: string;
  items: POItem[]; total_qty: number; status: string;
};
type TraceStep = {
  step: number; thought: string; action: string;
  action_input?: unknown; observation?: unknown; output?: unknown;
};
type AgentResult = { answer: string; purchase_orders: PurchaseOrder[]; trace: TraceStep[] };
type LowStock = { warehouse: string; sku: string; name: string; current_stock: number; min_stock: number };
type Product = { id: number; sku: string; name: string; price: number; supplier: string | null };
type TabId = "dashboard" | "agent" | "trace";

const EXAMPLES = [
  "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.",
  "Cek barang yang menipis di gudang Jakarta dan hitung jumlah restock-nya.",
  "Tampilkan semua barang yang stoknya di bawah minimum.",
];

export default function Home() {
  const [tab, setTab] = useState<TabId>("dashboard");
  const [command, setCommand] = useState(EXAMPLES[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AgentResult | null>(null);
  const [lowStock, setLowStock] = useState<LowStock[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    fetch(`${API}/health`).then((r) => setOnline(r.ok)).catch(() => setOnline(false));
    fetch(`${API}/inventory/low-stock`).then((r) => r.json()).then(setLowStock).catch(() => {});
    fetch(`${API}/products`).then((r) => r.json()).then(setProducts).catch(() => {});
  }, []);

  async function runAgent() {
    setLoading(true); setError(""); setResult(null);
    try {
      const res = await fetch(`${API}/run-task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setResult(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Terjadi kesalahan");
    } finally {
      setLoading(false);
    }
  }

  const uniqueSuppliers = new Set(products.map((p) => p.supplier).filter(Boolean)).size;
  const kekurangan = lowStock.reduce((a, it) => a + (it.min_stock - it.current_stock), 0);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white font-bold text-lg">S</div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 leading-tight">SupplyChainOps</h1>
              <p className="text-xs text-slate-500">Autonomous Restocking Agent</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className={`w-2.5 h-2.5 rounded-full ${online === null ? "bg-slate-300" : online ? "bg-emerald-500" : "bg-red-500"}`} />
            <span className="text-slate-500">
              {online === null ? "Menghubungkan…" : online ? "Backend terhubung" : "Backend offline"}
            </span>
          </div>
        </div>
        <div className="max-w-6xl mx-auto px-6 flex gap-1">
          {([
            ["dashboard", "Dashboard"],
            ["agent", "Agent Workspace"],
            ["trace", "Execution Trace"],
          ] as [TabId, string][]).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${
                tab === id ? "border-indigo-600 text-indigo-600" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        {tab === "dashboard" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard label="Total Produk" value={products.length} />
              <StatCard label="Perlu Restock" value={lowStock.length} tone="red" />
              <StatCard label="Supplier Aktif" value={uniqueSuppliers} />
              <StatCard label="Kekurangan Unit" value={kekurangan} tone="amber" />
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h2 className="font-semibold text-slate-900">Barang di Bawah Minimum</h2>
                <p className="text-xs text-slate-500">Data langsung dari database backend</p>
              </div>
              {lowStock.length === 0 ? (
                <p className="px-5 py-8 text-center text-slate-400 text-sm">Tidak ada data / semua stok aman.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr className="text-left">
                      <th className="px-5 py-2.5 font-medium">Gudang</th>
                      <th className="py-2.5 font-medium">SKU</th>
                      <th className="py-2.5 font-medium">Nama</th>
                      <th className="py-2.5 font-medium text-right">Stok</th>
                      <th className="px-5 py-2.5 font-medium text-right">Min</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lowStock.map((it, i) => (
                      <tr key={i} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-5 py-2.5">{it.warehouse}</td>
                        <td className="py-2.5 font-mono text-xs text-slate-500">{it.sku}</td>
                        <td className="py-2.5">{it.name}</td>
                        <td className="py-2.5 text-right font-semibold text-red-600">{it.current_stock}</td>
                        <td className="px-5 py-2.5 text-right text-slate-500">{it.min_stock}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === "agent" && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
              <h2 className="font-semibold text-slate-900 mb-1">Perintah Operasional</h2>
              <p className="text-xs text-slate-500 mb-3">Tulis perintah dalam bahasa biasa, agent mengerjakannya langkah demi langkah.</p>
              <textarea
                className="w-full border border-slate-300 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
                rows={3}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
              />
              <div className="flex flex-wrap gap-2 mt-3">
                {EXAMPLES.map((ex, i) => (
                  <button key={i} onClick={() => setCommand(ex)}
                    className="text-xs px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200">
                    Contoh {i + 1}
                  </button>
                ))}
              </div>
              <button
                onClick={runAgent}
                disabled={loading || online === false}
                className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                {loading && <Spinner />}
                {loading ? "Agent sedang bekerja…" : "Jalankan Agent"}
              </button>
              {loading && <p className="mt-3 text-sm text-slate-500">Memanggil LLM &amp; tools, bisa 15–60 detik…</p>}
              {error && <p className="mt-3 text-sm text-red-600">⚠️ {error}</p>}
            </div>

            {result && (
              <>
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5">
                  <h2 className="font-semibold text-emerald-800 mb-2">Jawaban Akhir</h2>
                  <p className="text-slate-700 text-sm leading-relaxed">{result.answer}</p>
                  <button onClick={() => setTab("trace")} className="mt-3 text-sm text-indigo-600 hover:underline">
                    Lihat langkah detail di Execution Trace →
                  </button>
                </div>
                {result.purchase_orders?.length > 0 && (
                  <div>
                    <h2 className="font-semibold text-slate-900 mb-3">Draf Purchase Order</h2>
                    <div className="grid gap-4 md:grid-cols-2">
                      {result.purchase_orders.map((po, i) => (
                        <div key={i} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                          <div className="flex justify-between items-center mb-2">
                            <span className="font-mono text-xs text-slate-500">{po.po_number}</span>
                            <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">{po.status}</span>
                          </div>
                          <p className="font-semibold text-slate-900">{po.supplier}</p>
                          <ul className="mt-3 text-sm text-slate-600 space-y-1.5">
                            {po.items.map((it, j) => (
                              <li key={j} className="flex justify-between">
                                <span>{it.name} <span className="text-slate-400 font-mono text-xs">{it.sku}</span></span>
                                <span className="font-medium">{it.qty}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between text-sm">
                            <span className="text-slate-500">Total</span>
                            <span className="font-bold text-slate-900">{po.total_qty} unit</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === "trace" && (
          <div>
            {!result ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
                <p className="text-slate-400 mb-3">Belum ada eksekusi.</p>
                <button onClick={() => setTab("agent")} className="text-indigo-600 text-sm hover:underline">
                  Jalankan agent dulu →
                </button>
              </div>
            ) : (
              <div className="relative pl-6">
                <div className="absolute left-2 top-2 bottom-2 w-px bg-slate-200" />
                <div className="space-y-4">
                  {result.trace.map((s, i) => {
                    const isFinal = s.action === "final";
                    return (
                      <div key={i} className="relative">
                        <span className={`absolute -left-[18px] top-4 w-3 h-3 rounded-full ring-4 ring-slate-100 ${isFinal ? "bg-emerald-500" : "bg-indigo-500"}`} />
                        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                          <div className="flex items-center gap-2 mb-2">
                            <span className="text-xs font-bold bg-slate-800 text-white rounded-full w-6 h-6 flex items-center justify-center">{s.step}</span>
                            <span className={`text-xs font-mono px-2 py-0.5 rounded-full ${isFinal ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>{s.action}</span>
                          </div>
                          <p className="text-sm text-slate-600 italic mb-2">{s.thought}</p>
                          {s.action_input != null && <Block label="Input" tone="slate" data={s.action_input} />}
                          {s.observation != null && <Block label="Observation" tone="slate" data={s.observation} />}
                          {s.output != null && <Block label="Output" tone="emerald" data={s.output} />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function StatCard({ label, value, tone = "indigo" }: { label: string; value: number; tone?: "indigo" | "red" | "amber" }) {
  const colors: Record<string, string> = { indigo: "text-indigo-600", red: "text-red-600", amber: "text-amber-600" };
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
      <p className="text-xs text-slate-500 mb-1">{label}</p>
      <p className={`text-3xl font-bold ${colors[tone]}`}>{value}</p>
    </div>
  );
}

function Block({ label, data, tone }: { label: string; data: unknown; tone: "slate" | "emerald" }) {
  const bg = tone === "emerald" ? "bg-emerald-50" : "bg-slate-50";
  return (
    <div className="mt-1">
      <p className="text-[10px] uppercase tracking-wide text-slate-400 mb-1">{label}</p>
      <pre className={`text-xs ${bg} rounded-lg p-2.5 max-h-48 overflow-auto whitespace-pre-wrap break-words`}>
        {JSON.stringify(data, null, 2)}
      </pre>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}