"use client";

import Link from "next/link";
import { useAgent } from "../components/AgentContext";

export default function Reports() {
  const { result } = useAgent();

  if (!result) {
    return (
      <div className="p-6">
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-12 text-center">
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant mb-3">Belum ada laporan. Jalankan agent dulu.</p>
          <Link href="/agent" className="font-label text-label-md text-brand-indigo dark:text-dark-primary hover:underline">Ke Agent Workspace →</Link>
        </div>
      </div>
    );
  }

  const pos = result.purchase_orders ?? [];
  const totalUnits = pos.reduce((a, p) => a + p.total_qty, 0);

  function download() {
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `supplychainops-report-${Date.now()}.json`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Run history */}
      <aside className="lg:col-span-3 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-4 shadow-sm flex flex-col gap-3">
        <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface px-1">Run History</h2>
        <div className="block p-3 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-brand-indigo dark:border-dark-primary">
          <div className="flex items-center justify-between gap-2">
            <span className="font-title text-title-sm text-light-primary dark:text-dark-primary">Run terbaru</span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Hari ini</span>
          </div>
          <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface mt-1">{pos.length} PO · {totalUnits} unit</p>
        </div>
      </aside>

      {/* Report doc */}
      <section className="lg:col-span-9 flex flex-col gap-6">
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="font-mono text-mono-sm text-brand-indigo dark:text-dark-primary font-semibold">EXECUTION REPORT</span>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface mt-0.5">Automated Restocking &amp; PO Report</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"><span className="material-symbols-outlined text-[17px]" aria-hidden>print</span>Print</button>
            <button onClick={download} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"><span className="material-symbols-outlined text-[17px]" aria-hidden>download</span>Download</button>
            <button className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-gradient-to-r from-brand-indigo to-brand-violet text-light-on-primary font-label text-label-md opacity-60 cursor-not-allowed"><span className="material-symbols-outlined text-[17px]" aria-hidden>send</span>Send to Supplier</button>
          </div>
        </div>

        <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-5">
          <div>
            <h3 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface mb-2">Executive Summary</h3>
            <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface max-w-prose">{result.answer}</p>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-light-outline-variant dark:border-dark-outline-variant">
            <Stat label="Purchase Order" value={`${pos.length}`} />
            <Stat label="Total Unit" value={`${totalUnits}`} />
            <Stat label="Langkah Agent" value={`${result.trace.length}`} />
          </div>
        </article>

        {pos.map((po, i) => (
          <article key={i} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-5">
            <header className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-light-outline-variant dark:border-dark-outline-variant">
              <div>
                <p className="font-mono text-mono-md text-brand-indigo dark:text-dark-primary font-semibold">PURCHASE ORDER · {po.po_number}</p>
                <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface mt-1">{po.supplier}</h3>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-warning-container text-on-warning-container">
                <span className="w-1.5 h-1.5 rounded-full bg-warning" aria-hidden></span>
                <span className="font-label text-label-md">{po.status}</span>
              </span>
            </header>
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant">
                  <tr>
                    <th className="px-4 py-2.5 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">SKU</th>
                    <th className="px-4 py-2.5 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Deskripsi</th>
                    <th className="px-4 py-2.5 text-right font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {po.items.map((it, j) => (
                    <tr key={j}>
                      <td className="px-4 py-3 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{it.sku}</td>
                      <td className="px-4 py-3 font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{it.name}</td>
                      <td className="px-4 py-3 text-right font-body text-body-md tabular-nums font-semibold text-light-on-surface dark:text-dark-on-surface">{it.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-end gap-6">
              <span className="font-label text-label-lg text-light-on-surface-variant dark:text-dark-on-surface-variant">Total Unit</span>
              <span className="font-headline text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">{po.total_qty}</span>
            </footer>
          </article>
        ))}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-4 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container">
      <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</p>
      <p className="font-headline text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface mt-0.5">{value}</p>
    </div>
  );
}