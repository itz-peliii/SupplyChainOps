"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const TITLES: Record<string, string> = {
  "/": "Operational Inventory",
  "/agent": "Agent Workspace",
  "/trace": "Trace Inspector",
  "/tools": "Tool Registry",
  "/reports": "Reports",
};

export default function Topbar() {
  const pathname = usePathname();
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    fetch(`${API}/health`).then((r) => setOnline(r.ok)).catch(() => setOnline(false));
  }, []);

  const title =
    TITLES[pathname] ??
    Object.entries(TITLES).find(([k]) => k !== "/" && pathname.startsWith(k))?.[1] ??
    "SupplyChainOps";

  return (
    <header className="h-16 shrink-0 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-b border-light-outline-variant dark:border-dark-outline-variant px-6 flex items-center justify-between gap-4">
      <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">{title}</h1>
      <div className="flex items-center gap-3">
        <label className="relative hidden md:block w-64">
          <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden>search</span>
          <input type="search" placeholder="Cari SKU, supplier, atau PO..." className="w-full pl-9 pr-3 py-1.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:outline-none focus:ring-2 focus:ring-brand-indigo" />
        </label>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container data-[off=true]:bg-light-error-container data-[off=true]:text-light-on-error-container" data-off={online === false}>
          <span className={`w-2 h-2 rounded-full ${online === null ? "bg-light-outline" : online ? "bg-success" : "bg-light-error"}`} aria-hidden></span>
          <span className="font-label text-label-md">{online === null ? "Menghubungkan…" : online ? "Connected" : "Offline"}</span>
        </span>

        <button type="button" aria-label="Toggle dark mode" onClick={() => document.documentElement.classList.toggle("dark")} className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant hover:text-light-on-surface dark:hover:text-dark-on-surface">
          <span className="material-symbols-outlined text-[18px]" aria-hidden>dark_mode</span>
        </button>

        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-indigo to-brand-violet text-white flex items-center justify-center font-label text-label-md">OP</div>
      </div>
    </header>
  );
}