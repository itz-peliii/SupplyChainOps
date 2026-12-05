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
    <div className="p-6 max-w-[1000px] w-full mx-auto flex flex-col gap-6">
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">Laporan Eksekusi</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">Ringkasan hasil kerja agent</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => window.print()} className="px-3 py-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container inline-flex items-center gap-1.5"><span className="material-symbols-outlined text-[18px]" aria-hidden>print</span>Print</button>
            <button onClick={download} className="px-3 py-2 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet text-white font-label text-label-md hover:opacity-90 inline-flex items-center gap-1.5"><span className="material-symbols-outlined text-[18px]" aria-hidden>download</span>Download</button>
          </div>
        </div>
        <div className="mt-4 pt-4 border-t border-light-outline-variant dark:border-dark-outline-variant">
          <p className="font-body text-body-lg text-light-on-surface dark:text-dark-on-surface">{result.answer}</p>
          <div className="grid grid-cols-3 gap-4 mt-4">
            <Stat label="Purchase Order" value={`${pos.length}`} />
            <Stat label="Total Unit" value={`${totalUnits}`} />
            <Stat label="Langkah Agent" value={`${result.trace.length}`} />
          </div>
        </div>
      </section>

      {pos.map((po, i) => (
        <section key={i} className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-light-outline-variant dark:border-dark-outline-variant pb-3 mb-3">
            <div>
              <h3 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">Purchase Order</h3>
              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{po.po_number} · {po.created_at}</p>
            </div>
            <span className="font-label text-label-md px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container">{po.status}</span>
          </div>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Supplier</p>
          <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-3">{po.supplier}</p>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-light-outline-variant dark:border-dark-outline-variant">
                <th className="py-2 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">SKU</th>
                <th className="py-2 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Produk</th>
                <th className="py-2 font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">Qty</th>
              </tr>
            </thead>
            <tbody>
              {po.items.map((it, j) => (
                <tr key={j} className="border-b border-light-outline-variant/50 dark:border-dark-outline-variant/50">
                  <td className="py-2 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">{it.sku}</td>
                  <td className="py-2 font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{it.name}</td>
                  <td className="py-2 font-body text-body-md tabular-nums text-right text-light-on-surface dark:text-dark-on-surface">{it.qty}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="py-2 font-title text-title-sm text-right text-light-on-surface dark:text-dark-on-surface">Total</td>
                <td className="py-2 font-title text-title-sm tabular-nums text-right text-light-on-surface dark:text-dark-on-surface">{po.total_qty}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-light-surface-container-low dark:bg-dark-surface-container rounded-md p-3">
      <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</p>
      <p className="font-display text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">{value}</p>
    </div>
  );
}