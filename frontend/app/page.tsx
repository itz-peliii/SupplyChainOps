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
type AgentResult = {
  answer: string; purchase_orders: PurchaseOrder[]; trace: TraceStep[];
};
type LowStock = {
  warehouse: string; sku: string; name: string;
  current_stock: number; min_stock: number;
};

export default function Home() {
  const [command, setCommand] = useState(
    "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order."
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AgentResult | null>(null);
  const [lowStock, setLowStock] = useState<LowStock[]>([]);

  useEffect(() => {
    fetch(`${API}/inventory/low-stock`)
      .then((r) => r.json())
      .then(setLowStock)
      .catch(() => {});
  }, []);

  async function runAgent() {
    setLoading(true);
    setError("");
    setResult(null);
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

  return (
    <main className="min-h-screen bg-slate-50 text-slate-800">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <header className="mb-8">
          <h1 className="text-3xl font-bold text-slate-900">SupplyChainOps</h1>
          <p className="text-slate-500">
            Autonomous Inventory &amp; Restocking Orchestration Agent
          </p>
        </header>

        {/* Dashboard low-stock */}
        <section className="mb-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-lg font-semibold mb-3">Barang di Bawah Minimum</h2>
          {lowStock.length === 0 ? (
            <p className="text-slate-400 text-sm">Tidak ada data / semua stok aman.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-2">Gudang</th><th>SKU</th><th>Nama</th>
                  <th className="text-right">Stok</th><th className="text-right">Min</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.map((it, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-2">{it.warehouse}</td>
                    <td>{it.sku}</td>
                    <td>{it.name}</td>
                    <td className="text-right font-medium text-red-600">{it.current_stock}</td>
                    <td className="text-right text-slate-500">{it.min_stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {/* Agent Playground */}
        <section className="mb-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-lg font-semibold mb-3">Agent Playground</h2>
          <textarea
            className="w-full border border-slate-300 rounded-lg p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
            rows={3}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
          />
          <button
            onClick={runAgent}
            disabled={loading}
            className="mt-3 px-5 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? "Agent sedang bekerja…" : "Jalankan Agent"}
          </button>
          {loading && (
            <p className="mt-3 text-sm text-slate-500 animate-pulse">
              Memanggil LLM &amp; tools (bisa 15–60 detik)…
            </p>
          )}
          {error && <p className="mt-3 text-sm text-red-600">⚠️ {error}</p>}
        </section>

        {result && (
          <>
            <section className="mb-6 bg-emerald-50 border border-emerald-200 rounded-xl p-5">
              <h2 className="text-lg font-semibold mb-2 text-emerald-800">Jawaban Akhir</h2>
              <p className="text-slate-700">{result.answer}</p>
            </section>

            {result.purchase_orders?.length > 0 && (
              <section className="mb-6">
                <h2 className="text-lg font-semibold mb-3">Draf Purchase Order</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  {result.purchase_orders.map((po, i) => (
                    <div key={i} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                      <div className="flex justify-between items-center mb-2">
                        <span className="font-mono text-sm text-slate-500">{po.po_number}</span>
                        <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded">{po.status}</span>
                      </div>
                      <p className="font-semibold">{po.supplier}</p>
                      <ul className="mt-2 text-sm text-slate-600 space-y-1">
                        {po.items.map((it, j) => (
                          <li key={j} className="flex justify-between">
                            <span>{it.name} ({it.sku})</span>
                            <span className="font-medium">{it.qty}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-2 pt-2 border-t border-slate-100 flex justify-between text-sm">
                        <span className="text-slate-500">Total</span>
                        <span className="font-semibold">{po.total_qty} unit</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="mb-10">
              <h2 className="text-lg font-semibold mb-3">Trace Inspector (langkah agent)</h2>
              <div className="space-y-3">
                {result.trace.map((s, i) => (
                  <div key={i} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs font-bold bg-slate-800 text-white rounded-full w-6 h-6 flex items-center justify-center">{s.step}</span>
                      <span className={`text-xs font-mono px-2 py-0.5 rounded ${s.action === "final" ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>{s.action}</span>
                    </div>
                    <p className="text-sm text-slate-600 italic mb-2">{s.thought}</p>
                    {s.action_input != null && (
                      <pre className="text-xs bg-slate-50 rounded p-2 overflow-x-auto mb-1">input: {JSON.stringify(s.action_input)}</pre>
                    )}
                    {s.observation != null && (
                      <pre className="text-xs bg-slate-50 rounded p-2 overflow-x-auto">hasil: {JSON.stringify(s.observation)}</pre>
                    )}
                    {s.output != null && (
                      <pre className="text-xs bg-emerald-50 rounded p-2 overflow-x-auto">{JSON.stringify(s.output, null, 2)}</pre>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}