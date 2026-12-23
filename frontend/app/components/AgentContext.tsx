"use client";

import { createContext, useContext, useRef, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export type POItem = { sku: string; name: string; qty: number };
export type PurchaseOrder = {
  po_number: string;
  supplier: string;
  created_at: string;
  items: POItem[];
  total_qty: number;
  status: string;
};
export type CustomerOrderApproval = {
  action: "create_customer_order";
  customer_name: string;
  items: { sku: string; warehouse: string; qty: number }[];
  total_qty: number;
  expires_at: string;
};
export type PurchaseOrderApproval = {
  action: "create_purchase_order";
  supplier_id: number;
  items: { sku: string; ordered_qty: number }[];
  total_ordered_qty: number;
  expires_at: string;
};
export type StockApproval = {
  action: "update_stock";
  sku: string;
  warehouse: string;
  current_stock: number;
  active_reserved_stock: number;
  available_stock: number;
  old_stock: number;
  new_stock: number;
  expires_at: string;
};
export type ApprovalDetail =
  | CustomerOrderApproval
  | PurchaseOrderApproval
  | StockApproval;
export type TraceStep = {
  run_id: string;
  step: number;
  action: string;
  input?: unknown;
  observation?: unknown;
  status: string;
};
export type RunStatus =
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "incomplete"
  | "rejected"
  | "expired"
  | "executing";
export type AgentStatus = "idle" | "running" | "error" | RunStatus;
export type AgentResult = {
  run_id: string;
  status: RunStatus;
  answer: string | null;
  purchase_orders?: PurchaseOrder[];
  trace: TraceStep[];
  approval?: ApprovalDetail | null;
  error?: string | null;
  error_type?: string | null;
  result?: unknown;
};

type Ctx = {
  command: string;
  setCommand: (s: string) => void;
  loading: boolean;
  error: string;
  result: AgentResult | null;
  status: AgentStatus;
  runAgent: () => Promise<void>;
  resolveApproval: (decision: "approve" | "reject") => Promise<void>;
};

const DEFAULT =
  "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.";

const AgentCtx = createContext<Ctx | null>(null);
const RUN_STATUSES = new Set<string>([
  "awaiting_approval",
  "completed",
  "failed",
  "incomplete",
  "rejected",
  "expired",
  "executing",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && RUN_STATUSES.has(value);
}

function isTraceStep(value: unknown): value is TraceStep {
  return (
    isRecord(value) &&
    typeof value.run_id === "string" &&
    typeof value.step === "number" &&
    Number.isInteger(value.step) &&
    typeof value.action === "string" &&
    typeof value.status === "string"
  );
}

function isApprovalDetail(value: unknown): value is ApprovalDetail {
  if (
    !isRecord(value) ||
    typeof value.expires_at !== "string" ||
    !Number.isFinite(Date.parse(value.expires_at))
  ) {
    return false;
  }
  if (value.action === "update_stock") {
    return (
      typeof value.sku === "string" &&
      typeof value.warehouse === "string" &&
      typeof value.current_stock === "number" &&
      typeof value.active_reserved_stock === "number" &&
      typeof value.available_stock === "number" &&
      typeof value.old_stock === "number" &&
      typeof value.new_stock === "number"
    );
  }
  if (value.action === "create_customer_order") {
    return (
      typeof value.customer_name === "string" &&
      typeof value.total_qty === "number" &&
      Array.isArray(value.items) &&
      value.items.every(
        (item) =>
          isRecord(item) &&
          typeof item.sku === "string" &&
          typeof item.warehouse === "string" &&
          typeof item.qty === "number",
      )
    );
  }
  if (value.action === "create_purchase_order") {
    return (
      typeof value.supplier_id === "number" &&
      typeof value.total_ordered_qty === "number" &&
      Array.isArray(value.items) &&
      value.items.every(
        (item) =>
          isRecord(item) &&
          typeof item.sku === "string" &&
          typeof item.ordered_qty === "number",
      )
    );
  }
  return false;
}

function isPurchaseOrder(value: unknown): value is PurchaseOrder {
  return (
    isRecord(value) &&
    typeof value.po_number === "string" &&
    typeof value.supplier === "string" &&
    typeof value.created_at === "string" &&
    typeof value.status === "string" &&
    typeof value.total_qty === "number" &&
    Array.isArray(value.items) &&
    value.items.every(
      (item) =>
        isRecord(item) &&
        typeof item.sku === "string" &&
        typeof item.name === "string" &&
        typeof item.qty === "number",
    )
  );
}

function messageFromResponse(payload: unknown, fallback: string): string {
  if (!isRecord(payload)) return fallback;
  const detail = payload.detail;
  if (typeof detail === "string") return detail;
  if (isRecord(detail) && typeof detail.error === "string") {
    return detail.error;
  }
  if (typeof payload.error === "string") return payload.error;
  if (typeof payload.answer === "string") return payload.answer;
  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        isRecord(item) && "msg" in item ? String(item.msg) : String(item),
      )
      .join("; ");
  }
  return fallback;
}

function parseAgentResult(payload: unknown): AgentResult {
  if (!isRecord(payload)) {
    throw new Error("Server mengembalikan response run yang tidak valid.");
  }
  const { run_id: runId, status, answer, trace } = payload;
  if (
    typeof runId !== "string" ||
    !isRunStatus(status) ||
    (typeof answer !== "string" && answer !== null) ||
    !Array.isArray(trace) ||
    !trace.every(isTraceStep)
  ) {
    throw new Error("Server mengembalikan response run yang tidak valid.");
  }
  if (
    payload.status === "awaiting_approval" &&
    !isApprovalDetail(payload.approval)
  ) {
    throw new Error(
      "Response approval tidak valid: detail aksi tidak tersedia atau formatnya tidak dikenal.",
    );
  }
  if (
    payload.approval !== undefined &&
    payload.approval !== null &&
    !isApprovalDetail(payload.approval)
  ) {
    throw new Error("Server mengembalikan detail approval yang tidak valid.");
  }
  let purchaseOrders: PurchaseOrder[] | undefined;
  if (payload.purchase_orders !== undefined) {
    if (!Array.isArray(payload.purchase_orders)) {
      throw new Error(
        "Server mengembalikan daftar purchase order yang tidak valid.",
      );
    }
    purchaseOrders = payload.purchase_orders.map((item) => {
      if (!isPurchaseOrder(item)) {
        throw new Error(
          "Server mengembalikan daftar purchase order yang tidak valid.",
        );
      }
      return item;
    });
  }
  const approval =
    payload.approval === undefined || payload.approval === null
      ? payload.approval
      : isApprovalDetail(payload.approval)
        ? payload.approval
        : undefined;
  if (payload.approval != null && approval === undefined) {
    throw new Error("Server mengembalikan detail approval yang tidak valid.");
  }
  const error = payload.error;
  if (error !== undefined && error !== null && typeof error !== "string") {
    throw new Error("Server mengembalikan pesan error yang tidak valid.");
  }
  const errorType = payload.error_type;
  if (
    errorType !== undefined &&
    errorType !== null &&
    typeof errorType !== "string"
  ) {
    throw new Error("Server mengembalikan jenis error yang tidak valid.");
  }
  return {
    run_id: runId,
    status,
    answer,
    trace,
    purchase_orders: purchaseOrders,
    approval,
    error,
    error_type: errorType,
    result: payload.result,
  };
}

async function requestResult(
  url: string,
  init?: RequestInit,
): Promise<AgentResult> {
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      messageFromResponse(
        payload,
        `Permintaan gagal (HTTP ${response.status}).`,
      ),
    );
  }
  return parseAgentResult(payload);
}

function resultError(result: AgentResult): string {
  if (
    result.status === "failed" ||
    result.status === "incomplete" ||
    result.status === "rejected" ||
    result.status === "expired"
  ) {
    return result.error || result.answer || `Run berakhir dengan status ${result.status}.`;
  }
  return "";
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
  const requestInFlight = useRef(false);

  async function runAgent() {
    if (requestInFlight.current || result?.status === "awaiting_approval") {
      return;
    }
    requestInFlight.current = true;
    setLoading(true);
    setError("");
    setResult(null);
    setStatus("running");
    try {
      const nextResult = await requestResult(`${API}/run-task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      setResult(nextResult);
      setStatus(nextResult.status);
      setError(resultError(nextResult));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Terjadi kesalahan.";
      setError(message);
      setStatus("error");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }

  async function resolveApproval(decision: "approve" | "reject") {
    if (
      requestInFlight.current ||
      !result ||
      result.status !== "awaiting_approval"
    ) {
      return;
    }
    requestInFlight.current = true;
    setLoading(true);
    setError("");
    const runId = result.run_id;
    try {
      const nextResult = await requestResult(
        `${API}/runs/${encodeURIComponent(runId)}/approval`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      );
      setResult(nextResult);
      setStatus(nextResult.status);
      setError(resultError(nextResult));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Terjadi kesalahan.";
      setError(message);
      try {
        const currentRun = await requestResult(
          `${API}/runs/${encodeURIComponent(runId)}`,
        );
        setResult(currentRun);
        setStatus(currentRun.status);
        const currentError = resultError(currentRun);
        setError(
          currentError ||
            (currentRun.status === "awaiting_approval"
              ? message
              : "Status run diperbarui dari server setelah respons approval tidak dapat dipastikan."),
        );
      } catch (refreshError) {
        const refreshMessage =
          refreshError instanceof Error
            ? refreshError.message
            : "Status run tidak dapat diperbarui.";
        setError(`${message} ${refreshMessage}`);
      }
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }

  return (
    <AgentCtx.Provider
      value={{
        command,
        setCommand,
        loading,
        error,
        result,
        status,
        runAgent,
        resolveApproval,
      }}
    >
      {children}
    </AgentCtx.Provider>
  );
}
