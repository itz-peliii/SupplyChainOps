"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/", label: "Dashboard", icon: "dashboard" },
  { href: "/orders", label: "Orders", icon: "receipt_long" },
  { href: "/purchase-orders", label: "Purchase Orders", icon: "local_shipping" },
  { href: "/agent", label: "Agent Workspace", icon: "smart_toy" },
  { href: "/reports", label: "Reports", icon: "description" },
];

export default function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="w-60 shrink-0 min-h-screen bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-r border-light-outline-variant dark:border-dark-outline-variant flex flex-col justify-between p-4">
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-3 px-2 pt-1">
          <div className="w-9 h-9 rounded-md bg-gradient-to-br from-brand-indigo to-brand-violet flex items-center justify-center text-light-on-primary shadow-sm shrink-0">
            <span className="material-symbols-outlined text-[20px]" aria-hidden>hub</span>
          </div>
          <div className="min-w-0">
            <p className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface leading-tight">SupplyChainOps</p>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">AI Ops Command</p>
          </div>
        </div>

        <nav className="flex flex-col gap-1">
          {NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-md transition-colors ${
                  active
                    ? "bg-light-surface-container-low dark:bg-dark-surface-container text-light-primary dark:text-dark-primary border border-light-outline-variant dark:border-dark-outline-variant"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[20px]" style={active ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden>{item.icon}</span>
                <span className="font-label text-label-lg">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-light-outline-variant dark:border-dark-outline-variant">
        <div className="px-3 py-2.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container">
          <p className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">ID-OPS · Production</p>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">2 warehouses · UAS demo</p>
        </div>
      </div>
    </aside>
  );
}