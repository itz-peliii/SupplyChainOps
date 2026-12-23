"use client";

import { createContext, useContext, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export type POItem = { sku: string; name: string; qty: number };
export type PurchaseOrder = {
  po_number: string; supplier: string; created_at: string;
  items: POItem[]; total_qty: number; status: string;
};
export type StockApproval = {
  action: "update_stock";
  sku: string;
  warehouse: string;
  old_stock: number;
  new_stock: number;
  expires_at: string;
};
export type TraceStep = {
  run_id: string;
  step: number;
  action: string;
  input?: unknown;
  observation?: unknown;
  status: string;
};
export type AgentStatus =
  | "idle" | "running" | "awaiting_approval" | "completed"
  | "failed" | "incomplete" | "rejected" | "expired" | "error";
export type AgentResult = {
  run_id: string;
  status: Exclude<AgentStatus, "idle" | "running" | "error">;
  answer: string;
  purchase_orders?: PurchaseOrder[];
  trace: TraceStep[];
  approval?: StockApproval;
  error?: string | null;
  error_type?: string | null;
  result?: unknown;
};

type Ctx = {
  command: string; setCommand: (s: string) => void;
  loading: boolean; error: string; result: AgentResult | null; status: AgentStatus;
  runAgent: () => Promise<void>;
  resolveApproval: (decision: "approve" | "reject") => Promise<void>;
};

const DEFAULT = "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.";

const AgentCtx = createContext<Ctx | null>(null);

function messageFromResponse(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const data = payload as Record<string, unknown>;
  const detail = data.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") {
    const detailObject = detail as Record<string, unknown>;
    if (typeof detailObject.error === "string") return detailObject.error;
  }
  if (typeof data.error === "string") return data.error;
  if (typeof data.answer === "string") return data.answer;
  if (Array.isArray(detail)) {
    return detail.map((item) => {
      if (item && typeof item === "object" && "msg" in item) {
        return String(item.msg);
      }
      return String(item);
    }).join("; ");
  }
  return fallback;
}

async function requestResult(url: string, init?: RequestInit): Promise<AgentResult> {
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(messageFromResponse(payload, `Permintaan gagal (HTTP ${response.status}).`));
  }
  if (!payload || typeof payload !== "object") {
    throw new Error("Server mengembalikan response yang tidak valid.");
  }
  return payload as AgentResult;
}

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
      const nextResult = await requestResult(`${API}/run-task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      setResult(nextResult);
      setStatus(nextResult.status);
      if (nextResult.status === "failed") {
        setError(nextResult.error || nextResult.answer);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Terjadi kesalahan";
      setError(message);
      setStatus("error");
    } finally {
      setLoading(false);
    }
  }

  async function resolveApproval(decision: "approve" | "reject") {
    if (!result) return;
    setLoading(true); setError("");
    try {
      const nextResult = await requestResult(`${API}/runs/${encodeURIComponent(result.run_id)}/approval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      setResult(nextResult);
      setStatus(nextResult.status);
      if (nextResult.status === "failed" || nextResult.status === "expired") {
        setError(nextResult.error || nextResult.answer);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Terjadi kesalahan";
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AgentCtx.Provider value={{
      command, setCommand, loading, error, result, status, runAgent, resolveApproval,
    }}>
      {children}
    </AgentCtx.Provider>
  );
}
