"use client";

import { createContext, useContext, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export type POItem = { sku: string; name: string; qty: number };
export type PurchaseOrder = {
  po_number: string; supplier: string; created_at: string;
  items: POItem[]; total_qty: number; status: string;
};
export type TraceStep = {
  step: number; thought: string; action: string;
  action_input?: unknown; observation?: unknown; output?: unknown;
};
export type AgentResult = { answer: string; purchase_orders: PurchaseOrder[]; trace: TraceStep[] };
export type AgentStatus = "idle" | "running" | "completed" | "error";

type Ctx = {
  command: string; setCommand: (s: string) => void;
  loading: boolean; error: string; result: AgentResult | null; status: AgentStatus;
  runAgent: () => Promise<void>;
};

const DEFAULT = "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.";

const AgentCtx = createContext<Ctx | null>(null);

export function useAgent() {
  const c = useContext(AgentCtx);
  if (!c) throw new Error("useAgent harus dipakai di dalam <AgentProvider>");
  return c;
}

export function AgentProvider({ children }: { children: React.ReactNode }) {
  const [command, setCommand] = useState(DEFAULT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AgentResult | null>(null);
  const [status, setStatus] = useState<AgentStatus>("idle");

  async function runAgent() {
    setLoading(true); setError(""); setResult(null); setStatus("running");
    try {
      const res = await fetch(`${API}/run-task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setResult(await res.json());
      setStatus("completed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Terjadi kesalahan");
      setStatus("error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AgentCtx.Provider value={{ command, setCommand, loading, error, result, status, runAgent }}>
      {children}
    </AgentCtx.Provider>
  );
}