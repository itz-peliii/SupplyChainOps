"use client";

import Link from "next/link";
import { useAgent } from "../components/AgentContext";

const EXAMPLES = [
  "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.",
  "Cek barang yang menipis di gudang Jakarta dan hitung jumlah restock-nya.",
  "Tampilkan semua barang yang stoknya di bawah minimum.",
];
const FLOW = ["User Input", "Harness", "LLM Reasoning", "Tool Selection", "Tool Execution", "Observation", "Final Output"];
const STATUS = {
  idle: { label: "Idle", cls: "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant", dot: "bg-light-outline" },
  running: { label: "Running", cls: "bg-warning-container text-on-warning-container", dot: "bg-warning animate-pulse" },
  completed: { label: "Completed", cls: "bg-success-container text-on-success-container", dot: "bg-success" },
  error: { label: "Error", cls: "bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container", dot: "bg-light-error" },
} as const;

export default function AgentWorkspace() {
  const { command, setCommand, loading, error, result, status, runAgent } = useAgent();
  const s = STATUS[status];
  const nodeCls =
    status === "running" ? "bg-brand-indigo/10 border-brand-indigo text-brand-indigo animate-pulse"
    : status === "completed" ? "bg-brand-indigo text-white border-brand-indigo"
    : "bg-light-surface-container-low dark:bg-dark-surface-container border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant";

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Perintah Operasional</h2>
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${s.cls}`}>
            <span className={`w-2 h-2 rounded-full ${s.dot}`} aria-hidden></span>
            <span className="font-label text-label-md">{s.label}</span>
          </span>
        </div>
        <textarea value={command} onChange={(e) => setCommand(e.target.value)} rows={3}
          className="w-full border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-3 bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo resize-none" />
        <div className="flex flex-wrap gap-2 mt-3">
          {EXAMPLES.map((ex, i) => (
            <button key={i} onClick={() => setCommand(ex)} className="font-label text-label-md px-3 py-1.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high">Contoh {i + 1}</button>
          ))}
        </div>
        <button onClick={runAgent} disabled={loading}
          className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-lg hover:opacity-90 disabled:opacity-50">
          <span className={`material-symbols-outlined text-[20px] ${loading ? "animate-spin" : ""}`} aria-hidden>{loading ? "progress_activity" : "play_arrow"}</span>
          {loading ? "Agent sedang bekerja…" : "Jalankan Agent"}
        </button>
        {loading && <p className="mt-3 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Memanggil LLM &amp; tools, bisa 15–60 detik…</p>}
        {error && <p className="mt-3 font-body text-body-sm text-light-error dark:text-dark-error">⚠️ {error}</p>}
      </section>

      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm">
        <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-4">Alur Eksekusi Agent</h2>
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {FLOW.map((n, i) => (
            <div key={n} className="flex items-center gap-2 shrink-0">
              <div className={`px-3 py-2 rounded-md border font-label text-label-md whitespace-nowrap transition ${nodeCls}`}>{n}</div>
              {i < FLOW.length - 1 && <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden>arrow_forward</span>}
            </div>
          ))}
        </div>
      </section>

      {result && (
        <>
          <section className="bg-success-container/40 dark:bg-dark-surface-container border border-success/40 dark:border-dark-outline-variant rounded-lg p-5">
            <div className="flex items-center justify-between gap-3 mb-2">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Jawaban Akhir</h2>
              <Link href="/trace" className="font-label text-label-md text-brand-indigo dark:text-dark-primary hover:underline">Lihat Trace →</Link>
            </div>
            <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{result.answer}</p>
          </section>

          {result.purchase_orders?.length > 0 && (
            <section>
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-3">Draf Purchase Order</h2>
              <div className="grid gap-4 md:grid-cols-2">
                {result.purchase_orders.map((po, i) => (
                  <article key={i} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-4 shadow-sm">
                    <div className="flex justify-between items-center mb-2">
                      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{po.po_number}</span>
                      <span className="font-label text-label-sm px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container">{po.status}</span>
                    </div>
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">{po.supplier}</p>
                    <ul className="mt-2 flex flex-col gap-1">
                      {po.items.map((it, j) => (
                        <li key={j} className="flex justify-between font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          <span>{it.name} <span className="font-mono text-mono-sm">{it.sku}</span></span>
                          <span className="font-medium text-light-on-surface dark:text-dark-on-surface">{it.qty}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant flex justify-between font-body text-body-md">
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Total</span>
                      <span className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">{po.total_qty} unit</span>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}