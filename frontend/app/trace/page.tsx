"use client";

import Link from "next/link";
import { useAgent } from "../components/AgentContext";

export default function TraceInspector() {
  const { result } = useAgent();

  if (!result) {
    return (
      <div className="p-6">
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-12 text-center">
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant mb-3">Belum ada eksekusi.</p>
          <Link href="/agent" className="font-label text-label-md text-brand-indigo dark:text-dark-primary hover:underline">Jalankan agent dulu →</Link>
        </div>
      </div>
    );
  }

  const iterations = result.trace.length;
  const toolCalls = result.trace.filter((s) => s.action !== "final").length;

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
      <div className="relative pl-6 order-2 lg:order-1">
        <div className="absolute left-2 top-2 bottom-2 w-px bg-light-outline-variant dark:bg-dark-outline-variant" />
        <div className="flex flex-col gap-4">
          {result.trace.map((s, i) => {
            const isFinal = s.action === "final";
            return (
              <div key={i} className="relative">
                <span className={`absolute -left-[18px] top-4 w-3 h-3 rounded-full ring-4 ring-light-background dark:ring-dark-background ${isFinal ? "bg-success" : "bg-brand-indigo"}`} />
                <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-4 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="font-label text-label-sm bg-light-inverse-surface dark:bg-dark-surface-container-highest text-light-inverse-on-surface dark:text-dark-on-surface rounded-full w-6 h-6 flex items-center justify-center">{s.step}</span>
                    <span className={`font-mono text-mono-sm px-2 py-0.5 rounded-full ${isFinal ? "bg-success-container text-on-success-container" : "bg-brand-indigo/10 text-brand-indigo dark:text-dark-primary"}`}>{s.action}</span>
                  </div>
                  <p className="font-body text-body-md italic text-light-on-surface-variant dark:text-dark-on-surface-variant mb-2">{s.thought}</p>
                  {s.action_input != null && <TraceBlock label="Input" data={s.action_input} />}
                  {s.observation != null && <TraceBlock label="Observation" data={s.observation} />}
                  {s.output != null && <TraceBlock label="Output" data={s.output} tone />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <aside className="order-1 lg:order-2">
        <div className="lg:sticky lg:top-6 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col gap-4">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Ringkasan Eksekusi</h2>
          <Stat label="Total Iterasi" value={iterations} />
          <Stat label="Panggilan Tool" value={toolCalls} />
          <Stat label="Purchase Order" value={result.purchase_orders?.length ?? 0} />
          <div className="pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container">
              <span className="w-2 h-2 rounded-full bg-success" aria-hidden></span>
              <span className="font-label text-label-md">Selesai</span>
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</p>
      <p className="font-display text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">{value}</p>
    </div>
  );
}

function TraceBlock({ label, data, tone }: { label: string; data: unknown; tone?: boolean }) {
  return (
    <div className="mt-1">
      <p className="font-label text-label-sm uppercase text-light-on-surface-variant dark:text-dark-on-surface-variant mb-1">{label}</p>
      <pre className={`font-mono text-mono-sm rounded-md p-2.5 max-h-56 overflow-auto whitespace-pre-wrap break-words text-light-on-surface dark:text-dark-on-surface ${tone ? "bg-success-container/40 dark:bg-dark-surface-container" : "bg-light-surface-container-low dark:bg-dark-surface-container"}`}>{JSON.stringify(data, null, 2)}</pre>
    </div>
  );
}