"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { useAgent } from "../components/AgentContext";

const EXAMPLES = [
  ["Audit stok Surabaya & PO urgen", "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order."],
  ["Cek gudang Jakarta", "Cek barang yang menipis di gudang Jakarta dan hitung jumlah restock-nya."],
  ["Semua stok menipis", "Tampilkan semua barang yang stoknya di bawah minimum."],
];
const NODES = [
  { label: "User Input", icon: "person" },
  { label: "Harness", icon: "settings_suggest" },
  { label: "LLM Reasoning", icon: "psychology" },
  { label: "Tool Selection", icon: "handyman" },
  { label: "Tool Execution", icon: "bolt" },
  { label: "Observation", icon: "visibility" },
  { label: "Final Output", icon: "task_alt" },
];

export default function AgentWorkspace() {
  const {
    command, setCommand, loading, error, result, status, runAgent, resolveApproval,
  } = useAgent();
  const [activeNode, setActiveNode] = useState(-1);

  useEffect(() => {
    if (status !== "running") return;
    let i = 0;
    const t = setInterval(() => { i = (i + 1) % NODES.length; setActiveNode(i); }, 320);
    return () => clearInterval(t);
  }, [status]);

  const visibleActiveNode = status === "running" ? activeNode : -1;
  const pill = (on: boolean, extra: string) =>
    `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-label text-label-md ${on ? extra + " font-semibold" : "text-light-on-surface-variant dark:text-dark-on-surface-variant"}`;

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      {/* Command card */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Autonomous Restocking Agent</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Perintahkan harness untuk cek stok, hitung restock, dan buat draf PO.</p>
          </div>
          <div className="flex items-center gap-1 bg-light-surface-container-low dark:bg-dark-surface-container p-1 rounded-full border border-light-outline-variant dark:border-dark-outline-variant">
            <span className={pill(status === "idle", "text-light-on-surface dark:text-dark-on-surface")}><span className="w-2 h-2 rounded-full bg-light-outline dark:bg-dark-outline"></span>Idle</span>
            <span className={pill(status === "running", "bg-gradient-to-r from-brand-indigo to-brand-violet text-light-on-primary")}><span className={`material-symbols-outlined text-[14px] ${status === "running" ? "animate-spin" : ""}`} aria-hidden>progress_activity</span>Running</span>
            <span className={pill(status === "awaiting_approval", "bg-warning-container text-on-warning-container")}><span className="material-symbols-outlined text-[15px]" aria-hidden>pending_actions</span>Awaiting approval</span>
            <span className={pill(status === "completed", "bg-success-container text-on-success-container")}><span className="material-symbols-outlined text-[15px]" aria-hidden>check_circle</span>Completed</span>
            <span className={pill(["failed", "error"].includes(status), "bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error")}><span className="material-symbols-outlined text-[15px]" aria-hidden>error</span>Failed</span>
          </div>
        </div>

        <textarea value={command} onChange={(e) => setCommand(e.target.value)} rows={3} className="w-full p-4 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-lg focus:outline-none focus:ring-2 focus:ring-brand-indigo resize-none" />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Contoh:</span>
            {EXAMPLES.map(([label, text], i) => (
              <button key={i} onClick={() => setCommand(text)} className="px-3 py-1.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md hover:border-brand-indigo transition-colors">{label}</button>
            ))}
          </div>
          <button onClick={runAgent} disabled={loading} className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-gradient-to-r from-brand-indigo to-brand-violet text-light-on-primary glow-active hover:opacity-95 disabled:opacity-50 transition-opacity">
            <span className={`material-symbols-outlined text-[18px] ${loading ? "animate-spin" : ""}`} aria-hidden>{loading ? "progress_activity" : "play_arrow"}</span>
            <span className="font-label text-label-lg">{loading ? "Menjalankan…" : "Run Agent"}</span>
          </button>
        </div>
        {error && <p className="font-body text-body-sm text-light-error dark:text-dark-error">⚠️ {error}</p>}
      </section>

      {/* Pipeline */}
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Live Harness Pipeline</h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {result ? `${result.trace.length} langkah dieksekusi` : "Menunggu perintah"}
            </span>
        </div>
        <div className="overflow-x-auto pb-2">
            <div className="flex items-center gap-2 min-w-[920px]">
                {NODES.map((n, i) => (
                    <Fragment key={n.label}>
                    <div className={`flex-1 basis-0 p-3 rounded-md text-center transition ${i === visibleActiveNode ? "bg-gradient-to-br from-brand-indigo to-brand-violet text-light-on-primary glow-active" : "bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface"}`}>
                        <span className="material-symbols-outlined text-[20px] mb-1 block" aria-hidden>{n.icon}</span>
                        <p className="font-label text-label-md">{n.label}</p>
                    </div>
                    {i < NODES.length - 1 && <span className="material-symbols-outlined text-[18px] text-light-outline dark:text-dark-outline shrink-0" aria-hidden>arrow_forward</span>}
                    </Fragment>
                ))}
            </div>
          <div className="mt-2 flex items-center justify-center gap-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span className="material-symbols-outlined text-[16px] text-brand-indigo dark:text-dark-primary" aria-hidden>replay</span>
            <span className="font-mono text-mono-sm">Loop back: Observation → LLM Reasoning sampai semua PO selesai</span>
          </div>
        </div>
      </section>

      {/* Results */}
      {result && (
        <section className="flex flex-col gap-5">
          {result.approval && (
            <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-warning rounded-lg p-6 shadow-sm flex flex-col gap-4">
              <header>
                <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  {status === "awaiting_approval" ? "Persetujuan perubahan stok" : "Status perubahan stok"}
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {status === "awaiting_approval"
                    ? "Periksa perubahan spesifik ini. Stok hanya berubah setelah Anda menyetujui."
                    : `Status: ${status}`}
                </p>
              </header>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">SKU</dt><dd className="font-mono text-light-on-surface dark:text-dark-on-surface">{result.approval.sku}</dd></div>
                <div><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Gudang</dt><dd className="font-body text-light-on-surface dark:text-dark-on-surface">{result.approval.warehouse}</dd></div>
                <div><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Stok lama</dt><dd className="font-mono text-light-on-surface dark:text-dark-on-surface">{result.approval.old_stock}</dd></div>
                <div><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Stok baru</dt><dd className="font-mono text-light-on-surface dark:text-dark-on-surface">{result.approval.new_stock}</dd></div>
              </dl>
              {status === "awaiting_approval" && (
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => resolveApproval("approve")}
                    disabled={loading}
                    className="px-4 py-2 rounded-md bg-success-container text-on-success-container font-label disabled:opacity-50"
                  >
                    {loading ? "Memproses…" : "Setujui perubahan"}
                  </button>
                  <button
                    onClick={() => resolveApproval("reject")}
                    disabled={loading}
                    className="px-4 py-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface font-label disabled:opacity-50"
                  >
                    Tolak
                  </button>
                </div>
              )}
            </article>
          )}
          <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-3">
            <header className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-[22px] text-brand-indigo dark:text-dark-primary" aria-hidden>auto_awesome</span>
                <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Final Agent Summary</h2>
              </div>
              <Link href="/trace" className="font-label text-label-md text-light-primary dark:text-dark-primary hover:underline">Inspect trace →</Link>
            </header>
            <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface max-w-prose">{result.answer}</p>
          </article>

          {(result.purchase_orders ?? []).length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              {(result.purchase_orders ?? []).map((po, i) => (
                <article key={i} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col justify-between gap-4">
                  <div className="flex flex-col gap-3">
                    <header className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-mono-md text-brand-indigo dark:text-dark-primary font-semibold">{po.po_number}</p>
                        <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mt-0.5">{po.supplier}</h3>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container">
                        <span className="w-1.5 h-1.5 rounded-full bg-warning" aria-hidden></span>
                        <span className="font-label text-label-md">{po.status}</span>
                      </span>
                    </header>
                    <div className="border-t border-light-outline-variant dark:border-dark-outline-variant pt-3 flex flex-col gap-2">
                      {po.items.map((it, j) => (
                        <div key={j} className="flex items-center justify-between text-body-sm">
                          <span className="text-light-on-surface dark:text-dark-on-surface"><span className="font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">{it.sku}</span> · {it.name}</span>
                          <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">×{it.qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <footer className="pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Total</span>
                    <span className="font-headline text-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">{po.total_qty} unit</span>
                  </footer>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}