"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const PAGE_SIZE = 200;

type OrderStatus = "draft" | "confirmed" | "shipped" | "cancelled";
type PurchaseOrderStatus =
  | "draft"
  | "approved"
  | "ordered"
  | "partially_received"
  | "received"
  | "cancelled";
type ReceiptStatus = "draft" | "posted" | "cancelled";
type OrderItem = {
  id: number;
  sku: string;
  warehouse: string;
  qty: number;
};
type CustomerOrder = {
  id: number;
  customer_name: string;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
};
type PurchaseOrderItem = {
  id: number;
  sku: string;
  ordered_qty: number;
  received_qty: number;
};
type PurchaseOrder = {
  id: number;
  supplier_id: number;
  supplier_name: string | null;
  status: PurchaseOrderStatus;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  ordered_at: string | null;
  items: PurchaseOrderItem[];
};
type ReceiptItem = {
  id: number;
  purchase_order_item_id: number;
  sku: string;
  qty: number;
};
type GoodsReceipt = {
  id: number;
  purchase_order_id: number;
  warehouse: string | null;
  status: ReceiptStatus;
  received_at: string;
  created_at: string;
  items: ReceiptItem[];
};
type StockMovement = {
  id: number;
  sku: string;
  warehouse: string;
  quantity: number;
  movement_type: string;
  reason: string;
  order_item_id: number | null;
  goods_receipt_item_id: number | null;
  moved_at: string;
};
type AgentRun = {
  run_id: string;
  task: string;
  status: string;
  created_at: string;
  updated_at: string;
  trace_step_count: number;
};
type TraceStep = {
  run_id: string;
  step: number;
  action: string;
  input?: unknown;
  observation?: unknown;
  status: string;
};
type AgentRunDetail = {
  run_id: string;
  status: string;
  trace: TraceStep[];
  answer?: string | null;
  error?: string | null;
};
type PurchaseOrderDetail = PurchaseOrder & { receipts: GoodsReceipt[] };
type Filters = {
  createdAtFrom: string;
  createdAtTo: string;
  orderStatus: string;
  purchaseOrderStatus: string;
  receiptStatus: string;
  runStatus: string;
  warehouse: string;
  sku: string;
  purchaseOrderId: string;
};
type ReportData = {
  orders: CustomerOrder[] | null;
  purchaseOrders: PurchaseOrder[] | null;
  receipts: GoodsReceipt[] | null;
  movements: StockMovement[] | null;
  runs: AgentRun[] | null;
};
type EndpointKey = keyof ReportData;
type EndpointErrors = Partial<Record<EndpointKey, string>>;

const EMPTY_FILTERS: Filters = {
  createdAtFrom: "",
  createdAtTo: "",
  orderStatus: "",
  purchaseOrderStatus: "",
  receiptStatus: "",
  runStatus: "",
  warehouse: "",
  sku: "",
  purchaseOrderId: "",
};

const EMPTY_DATA: ReportData = {
  orders: null,
  purchaseOrders: null,
  receipts: null,
  movements: null,
  runs: null,
};

const ENDPOINT_LABELS: Record<EndpointKey, string> = {
  orders: "GET /orders",
  purchaseOrders: "GET /purchase-orders",
  receipts: "GET /goods-receipts",
  movements: "GET /inventory/movements",
  runs: "GET /runs",
};

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Draft",
  confirmed: "Dikonfirmasi",
  shipped: "Dikirim",
  cancelled: "Dibatalkan",
};

const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  approved: "Disetujui",
  ordered: "Dipesan",
  partially_received: "Diterima sebagian",
  received: "Diterima",
  cancelled: "Dibatalkan",
};

const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  draft: "Draft",
  posted: "Diposting",
  cancelled: "Dibatalkan",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    value === "draft" ||
    value === "confirmed" ||
    value === "shipped" ||
    value === "cancelled"
  );
}

function isOrder(value: unknown): value is CustomerOrder {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.customer_name === "string" &&
    isOrderStatus(value.status) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string" &&
    Array.isArray(value.items) &&
    value.items.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === "number" &&
        typeof item.sku === "string" &&
        typeof item.warehouse === "string" &&
        typeof item.qty === "number",
    )
  );
}

function isPoStatus(value: unknown): value is PurchaseOrderStatus {
  return (
    value === "draft" ||
    value === "approved" ||
    value === "ordered" ||
    value === "partially_received" ||
    value === "received" ||
    value === "cancelled"
  );
}

function isPoItem(value: unknown): value is PurchaseOrderItem {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.sku === "string" &&
    typeof value.ordered_qty === "number" &&
    typeof value.received_qty === "number"
  );
}

function isPurchaseOrder(value: unknown): value is PurchaseOrder {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.supplier_id === "number" &&
    (typeof value.supplier_name === "string" || value.supplier_name === null) &&
    isPoStatus(value.status) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string" &&
    (typeof value.approved_at === "string" || value.approved_at === null) &&
    (typeof value.ordered_at === "string" || value.ordered_at === null) &&
    Array.isArray(value.items) &&
    value.items.every(isPoItem)
  );
}

function isReceiptStatus(value: unknown): value is ReceiptStatus {
  return value === "draft" || value === "posted" || value === "cancelled";
}

function isReceipt(value: unknown): value is GoodsReceipt {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.purchase_order_id === "number" &&
    (typeof value.warehouse === "string" || value.warehouse === null) &&
    isReceiptStatus(value.status) &&
    typeof value.received_at === "string" &&
    typeof value.created_at === "string" &&
    Array.isArray(value.items) &&
    value.items.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === "number" &&
        typeof item.purchase_order_item_id === "number" &&
        typeof item.sku === "string" &&
        typeof item.qty === "number",
    )
  );
}

function isMovement(value: unknown): value is StockMovement {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.sku === "string" &&
    typeof value.warehouse === "string" &&
    typeof value.quantity === "number" &&
    typeof value.movement_type === "string" &&
    typeof value.reason === "string" &&
    (typeof value.order_item_id === "number" || value.order_item_id === null) &&
    (typeof value.goods_receipt_item_id === "number" ||
      value.goods_receipt_item_id === null) &&
    typeof value.moved_at === "string"
  );
}

function isAgentRun(value: unknown): value is AgentRun {
  return (
    isRecord(value) &&
    typeof value.run_id === "string" &&
    typeof value.task === "string" &&
    typeof value.status === "string" &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string" &&
    typeof value.trace_step_count === "number"
  );
}

function isTraceStep(value: unknown): value is TraceStep {
  return (
    isRecord(value) &&
    typeof value.run_id === "string" &&
    typeof value.step === "number" &&
    typeof value.action === "string" &&
    typeof value.status === "string"
  );
}

function isRunDetail(value: unknown): value is AgentRunDetail {
  return (
    isRecord(value) &&
    typeof value.run_id === "string" &&
    typeof value.status === "string" &&
    Array.isArray(value.trace) &&
    value.trace.every(isTraceStep) &&
    (value.answer === undefined || value.answer === null || typeof value.answer === "string") &&
    (value.error === undefined || value.error === null || typeof value.error === "string")
  );
}

function isPurchaseOrderDetail(value: unknown): value is PurchaseOrderDetail {
  const receipts = isRecord(value) ? value.receipts : undefined;
  return isPurchaseOrder(value) && Array.isArray(receipts) && receipts.every(isReceipt);
}

function detailMessage(payload: unknown): string {
  if (!isRecord(payload)) return "";
  if (typeof payload.detail === "string") return payload.detail;
  if (isRecord(payload.detail) && typeof payload.detail.error === "string") {
    return payload.detail.error;
  }
  if (Array.isArray(payload.detail)) {
    return payload.detail
      .map((item) =>
        isRecord(item) && typeof item.msg === "string" ? item.msg : String(item),
      )
      .join("; ");
  }
  return "";
}

async function requestJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = detailMessage(payload);
    throw new Error(
      `${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`,
    );
  }
  return payload;
}

async function fetchAllPages<T>(
  path: string,
  params: URLSearchParams,
  guard: (value: unknown) => value is T,
  signal: AbortSignal,
): Promise<T[]> {
  const result: T[] = [];
  let offset = 0;
  while (true) {
    const pageParams = new URLSearchParams(params);
    pageParams.set("limit", String(PAGE_SIZE));
    pageParams.set("offset", String(offset));
    const url = `${API}${path}?${pageParams.toString()}`;
    const payload = await requestJson(url, signal);
    if (!Array.isArray(payload) || !payload.every(guard)) {
      throw new Error(`${path} offset ${offset}: response API tidak sesuai schema.`);
    }
    result.push(...payload);
    if (payload.length < PAGE_SIZE) return result;
    offset += PAGE_SIZE;
  }
}

function dateToIso(date: string, endOfDay: boolean): string | null {
  if (!date) return null;
  const value = new Date(
    `${date}T${endOfDay ? "23:59:59.999" : "00:00:00"}`,
  );
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

function dateTimestamp(value: string): number {
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  return Date.parse(hasTimezone ? value : `${value}Z`);
}

function matchesDate(value: string, filters: Filters): boolean {
  const timestamp = dateTimestamp(value);
  if (Number.isNaN(timestamp)) return false;
  const start = filters.createdAtFrom
    ? new Date(`${filters.createdAtFrom}T00:00:00`).getTime()
    : null;
  const end = filters.createdAtTo
    ? new Date(`${filters.createdAtTo}T23:59:59.999`).getTime()
    : null;
  return (
    (start === null || timestamp >= start) &&
    (end === null || timestamp <= end)
  );
}

function addDateRange(params: URLSearchParams, filters: Filters) {
  const start = dateToIso(filters.createdAtFrom, false);
  const end = dateToIso(filters.createdAtTo, true);
  if (start) params.set("created_at_from", start);
  if (end) params.set("created_at_to", end);
}

function queryParams(values: Record<string, string>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
  }
  return params;
}

function formatDate(value: string): string {
  const timestamp = dateTimestamp(value);
  return Number.isNaN(timestamp)
    ? value
    : new Date(timestamp).toLocaleString("id-ID");
}

function statusPill(status: string): string {
  if (["shipped", "received", "posted", "completed"].includes(status)) {
    return "bg-success-container text-on-success-container";
  }
  if (["cancelled", "failed", "rejected", "expired"].includes(status)) {
    return "bg-light-error-container text-light-error dark:bg-dark-error-container dark:text-dark-error";
  }
  if (["draft", "awaiting_approval", "partially_received"].includes(status)) {
    return "bg-warning-container text-on-warning-container";
  }
  return "bg-light-surface-container dark:bg-dark-surface-container";
}

function jsonLabel(value: unknown): string {
  if (value === undefined) return "Tidak ada";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function filterOrderRows(
  orders: CustomerOrder[],
  filters: Filters,
): CustomerOrder[] {
  const sku = filters.sku.trim().toLowerCase();
  const warehouse = filters.warehouse.trim().toLowerCase();
  return orders
    .map((order) => ({
      ...order,
      items: order.items.filter(
        (item) =>
          (!sku || item.sku.toLowerCase() === sku) &&
          (!warehouse || item.warehouse.toLowerCase() === warehouse),
      ),
    }))
    .filter((order) => order.items.length > 0);
}

function filterPurchaseOrders(
  orders: PurchaseOrder[],
  filters: Filters,
): PurchaseOrder[] {
  const sku = filters.sku.trim().toLowerCase();
  const id = filters.purchaseOrderId.trim();
  return orders
    .filter((order) => !id || String(order.id) === id)
    .map((order) => ({
      ...order,
      items: order.items.filter(
        (item) => !sku || item.sku.toLowerCase() === sku,
      ),
    }))
    .filter((order) => order.items.length > 0);
}

function filterReceipts(receipts: GoodsReceipt[], filters: Filters): GoodsReceipt[] {
  const sku = filters.sku.trim().toLowerCase();
  return receipts
    .filter((receipt) => matchesDate(receipt.created_at, filters))
    .map((receipt) => ({
      ...receipt,
      items: receipt.items.filter(
        (item) => !sku || item.sku.toLowerCase() === sku,
      ),
    }))
    .filter((receipt) => receipt.items.length > 0);
}

function filterMovements(
  movements: StockMovement[],
  filters: Filters,
): StockMovement[] {
  return movements.filter((movement) => matchesDate(movement.moved_at, filters));
}

function ReportSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-5">
      <header className="mb-4">
        <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
          {title}
        </h2>
        <p className="mt-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {description}
        </p>
      </header>
      {children}
    </section>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-light-outline-variant px-4 py-8 text-center text-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
      {children}
    </p>
  );
}

function Stat({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-md bg-light-surface-container-low p-4 dark:bg-dark-surface-container">
      <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {label}
      </p>
      <p className="mt-1 font-headline text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
        {value}
      </p>
    </div>
  );
}

export default function Reports() {
  const [draftFilters, setDraftFilters] = useState<Filters>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(EMPTY_FILTERS);
  const [data, setData] = useState<ReportData>(EMPTY_DATA);
  const [errors, setErrors] = useState<EndpointErrors>({});
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [filterError, setFilterError] = useState("");
  const [selectedPoId, setSelectedPoId] = useState<number | null>(null);
  const [poDetail, setPoDetail] = useState<PurchaseOrderDetail | null>(null);
  const [poDetailError, setPoDetailError] = useState("");
  const [poDetailLoading, setPoDetailLoading] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<AgentRunDetail | null>(null);
  const [runDetailError, setRunDetailError] = useState("");
  const [runDetailLoading, setRunDetailLoading] = useState(false);
  const poRequestId = useRef(0);
  const runRequestId = useRef(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const orderParams = queryParams({
      status: appliedFilters.orderStatus,
    });
    addDateRange(orderParams, appliedFilters);

    const poParams = queryParams({
      status: appliedFilters.purchaseOrderStatus,
    });
    addDateRange(poParams, appliedFilters);

    const receiptParams = queryParams({
      warehouse: appliedFilters.warehouse.trim(),
      purchase_order_id: appliedFilters.purchaseOrderId.trim(),
      status: appliedFilters.receiptStatus,
    });
    const movementParams = queryParams({
      warehouse: appliedFilters.warehouse.trim(),
      sku: appliedFilters.sku.trim(),
    });
    const runParams = queryParams({
      status: appliedFilters.runStatus,
    });
    addDateRange(runParams, appliedFilters);

    const pending = Promise.allSettled([
      fetchAllPages("/orders", orderParams, isOrder, controller.signal),
      fetchAllPages(
        "/purchase-orders",
        poParams,
        isPurchaseOrder,
        controller.signal,
      ),
      fetchAllPages("/goods-receipts", receiptParams, isReceipt, controller.signal),
      fetchAllPages(
        "/inventory/movements",
        movementParams,
        isMovement,
        controller.signal,
      ),
      fetchAllPages("/runs", runParams, isAgentRun, controller.signal),
    ]);

    pending.then((results) => {
      if (!active) return;
      const nextData: ReportData = {
        orders: results[0].status === "fulfilled" ? results[0].value : null,
        purchaseOrders:
          results[1].status === "fulfilled" ? results[1].value : null,
        receipts: results[2].status === "fulfilled" ? results[2].value : null,
        movements: results[3].status === "fulfilled" ? results[3].value : null,
        runs: results[4].status === "fulfilled" ? results[4].value : null,
      };
      const endpointKeys: EndpointKey[] = [
        "orders",
        "purchaseOrders",
        "receipts",
        "movements",
        "runs",
      ];
      const nextErrors: EndpointErrors = {};
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          const key = endpointKeys[index];
          const reason =
            result.reason instanceof Error
              ? result.reason.message
              : "Permintaan gagal.";
          nextErrors[key] = `${ENDPOINT_LABELS[key]}: ${reason}`;
        }
      });
      setData(nextData);
      setErrors(nextErrors);
      setLoadedAt(new Date().toISOString());
      setLoading(false);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [appliedFilters]);

  const visibleOrders = data.orders
    ? filterOrderRows(data.orders, appliedFilters)
    : [];
  const visiblePurchaseOrders = data.purchaseOrders
    ? filterPurchaseOrders(data.purchaseOrders, appliedFilters)
    : [];
  const visibleReceipts = data.receipts
    ? filterReceipts(data.receipts, appliedFilters)
    : [];
  const visibleMovements = data.movements
    ? filterMovements(data.movements, appliedFilters)
    : [];
  const visibleRuns = data.runs ?? [];
  const successfulEndpointCount = Object.values(data).filter(
    (value) => value !== null,
  ).length;
  const failedEndpointCount = Object.keys(errors).length;
  const shippedOrders = visibleOrders.filter(
    (order) => order.status === "shipped",
  );
  const shippedQty = shippedOrders.reduce(
    (total, order) =>
      total + order.items.reduce((subtotal, item) => subtotal + item.qty, 0),
    0,
  );
  const openPoCount = visiblePurchaseOrders.filter((order) =>
    ["draft", "approved", "ordered", "partially_received"].includes(
      order.status,
    ),
  ).length;
  const receivedQty = visibleReceipts
    .filter((receipt) => receipt.status === "posted")
    .reduce(
      (total, receipt) =>
        total + receipt.items.reduce((subtotal, item) => subtotal + item.qty, 0),
      0,
    );
  const latestMovement = visibleMovements[0] ?? null;

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilterError("");
    if (
      draftFilters.createdAtFrom &&
      draftFilters.createdAtTo &&
      draftFilters.createdAtFrom > draftFilters.createdAtTo
    ) {
      setFilterError("Tanggal mulai tidak boleh setelah tanggal akhir.");
      return;
    }
    poRequestId.current += 1;
    runRequestId.current += 1;
    setPoDetail(null);
    setSelectedPoId(null);
    setPoDetailError("");
    setRunDetail(null);
    setSelectedRunId(null);
    setRunDetailError("");
    setData(EMPTY_DATA);
    setErrors({});
    setLoadedAt(null);
    setLoading(true);
    setAppliedFilters({ ...draftFilters });
  }

  async function togglePurchaseOrderDetail(id: number) {
    const requestId = ++poRequestId.current;
    if (selectedPoId === id && poDetail?.id === id) {
      setSelectedPoId(null);
      setPoDetail(null);
      return;
    }
    setSelectedPoId(id);
    setPoDetail(null);
    setPoDetailError("");
    setPoDetailLoading(true);
    try {
      const payload = await requestJson(
        `${API}/purchase-orders/${id}`,
        new AbortController().signal,
      );
      if (!isPurchaseOrderDetail(payload)) {
        throw new Error("Respons detail PO tidak sesuai schema.");
      }
      if (requestId === poRequestId.current) setPoDetail(payload);
    } catch (error) {
      if (requestId === poRequestId.current) {
        setPoDetailError(
          error instanceof Error ? error.message : "Gagal memuat detail PO.",
        );
      }
    } finally {
      if (requestId === poRequestId.current) setPoDetailLoading(false);
    }
  }

  async function toggleRunDetail(runId: string) {
    const requestId = ++runRequestId.current;
    if (selectedRunId === runId && runDetail?.run_id === runId) {
      setSelectedRunId(null);
      setRunDetail(null);
      return;
    }
    setSelectedRunId(runId);
    setRunDetail(null);
    setRunDetailError("");
    setRunDetailLoading(true);
    try {
      const payload = await requestJson(
        `${API}/runs/${encodeURIComponent(runId)}`,
        new AbortController().signal,
      );
      if (!isRunDetail(payload)) {
        throw new Error("Respons detail run tidak sesuai schema.");
      }
      if (requestId === runRequestId.current) setRunDetail(payload);
    } catch (error) {
      if (requestId === runRequestId.current) {
        setRunDetailError(
          error instanceof Error ? error.message : "Gagal memuat detail run.",
        );
      }
    } finally {
      if (requestId === runRequestId.current) setRunDetailLoading(false);
    }
  }

  function downloadReport() {
    if (!loadedAt || successfulEndpointCount === 0) return;
    const exported: Record<string, unknown> = {};
    if (data.orders !== null) exported.orders = visibleOrders;
    if (data.purchaseOrders !== null) {
      exported.purchase_orders = visiblePurchaseOrders;
    }
    if (data.receipts !== null) exported.goods_receipts = visibleReceipts;
    if (data.movements !== null) {
      exported.stock_movements = visibleMovements;
    }
    if (data.runs !== null) exported.agent_runs = visibleRuns;
    if (poDetail) exported.selected_purchase_order_detail = poDetail;
    if (runDetail) exported.selected_agent_run_detail = runDetail;

    const payload = {
      generated_at: loadedAt,
      filters: appliedFilters,
      partial: failedEndpointCount > 0,
      failed_endpoints: errors,
      data: exported,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "supplychainops-report.json";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  const inputClass =
    "w-full min-w-0 rounded-md border border-light-outline-variant bg-transparent px-3 py-2 text-sm text-light-on-surface dark:border-dark-outline-variant dark:text-dark-on-surface";

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-label text-label-md uppercase tracking-wide text-light-primary dark:text-dark-primary">
            Persistent data
          </p>
          <h1 className="mt-1 font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Operational Reports
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Laporan dimuat dari histori backend. Hasil Agent Workspace di browser
            tidak digunakan sebagai sumber laporan.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-md border border-light-outline-variant px-3 py-2 text-sm hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container"
          >
            Print
          </button>
          <button
            type="button"
            onClick={downloadReport}
            disabled={loading || successfulEndpointCount === 0}
            className="rounded-md border border-light-outline-variant px-3 py-2 text-sm hover:bg-light-surface-container-low disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container"
          >
            Download JSON
          </button>
        </div>
      </header>

      <section className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-5 print:hidden">
        <h2 className="mb-3 font-title text-title-md">Filter histori</h2>
        <form onSubmit={applyFilters} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="block text-xs font-medium">Dari tanggal</span>
              <input
                type="date"
                value={draftFilters.createdAtFrom}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    createdAtFrom: event.target.value,
                  }))
                }
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Sampai tanggal</span>
              <input
                type="date"
                value={draftFilters.createdAtTo}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    createdAtTo: event.target.value,
                  }))
                }
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Gudang</span>
              <input
                value={draftFilters.warehouse}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    warehouse: event.target.value,
                  }))
                }
                placeholder="Semua gudang"
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">SKU</span>
              <input
                value={draftFilters.sku}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    sku: event.target.value,
                  }))
                }
                placeholder="Semua SKU"
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">ID Purchase Order</span>
              <input
                type="number"
                min="1"
                value={draftFilters.purchaseOrderId}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    purchaseOrderId: event.target.value,
                  }))
                }
                placeholder="Semua PO"
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Status order</span>
              <select
                value={draftFilters.orderStatus}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    orderStatus: event.target.value,
                  }))
                }
                className={inputClass}
              >
                <option value="">Semua</option>
                <option value="draft">Draft</option>
                <option value="confirmed">Dikonfirmasi</option>
                <option value="shipped">Dikirim</option>
                <option value="cancelled">Dibatalkan</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Status PO</span>
              <select
                value={draftFilters.purchaseOrderStatus}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    purchaseOrderStatus: event.target.value,
                  }))
                }
                className={inputClass}
              >
                <option value="">Semua</option>
                {Object.entries(PO_STATUS_LABELS).map(([status, label]) => (
                  <option key={status} value={status}>{label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Status receipt</span>
              <select
                value={draftFilters.receiptStatus}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    receiptStatus: event.target.value,
                  }))
                }
                className={inputClass}
              >
                <option value="">Semua</option>
                {Object.entries(RECEIPT_STATUS_LABELS).map(([status, label]) => (
                  <option key={status} value={status}>{label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium">Status agent run</span>
              <select
                value={draftFilters.runStatus}
                onChange={(event) =>
                  setDraftFilters((current) => ({
                    ...current,
                    runStatus: event.target.value,
                  }))
                }
                className={inputClass}
              >
                <option value="">Semua</option>
                {[
                  "awaiting_approval",
                  "completed",
                  "failed",
                  "incomplete",
                  "rejected",
                  "expired",
                  "executing",
                ].map((status) => (
                  <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
                ))}
              </select>
            </label>
          </div>
          {filterError && (
            <p role="alert" className="text-sm text-light-error dark:text-dark-error">
              {filterError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="rounded-md bg-light-primary px-4 py-2 text-sm font-semibold text-white dark:bg-dark-primary dark:text-dark-on-primary"
            >
              Terapkan filter
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftFilters(EMPTY_FILTERS);
                setFilterError("");
                poRequestId.current += 1;
                runRequestId.current += 1;
                setPoDetail(null);
                setSelectedPoId(null);
                setRunDetail(null);
                setSelectedRunId(null);
                setData(EMPTY_DATA);
                setErrors({});
                setLoadedAt(null);
                setLoading(true);
                setAppliedFilters({ ...EMPTY_FILTERS });
              }}
              className="rounded-md border border-light-outline-variant px-4 py-2 text-sm dark:border-dark-outline-variant"
            >
              Reset
            </button>
            {loadedAt && (
              <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Data dimuat {formatDate(loadedAt)}
              </span>
            )}
          </div>
        </form>
        <p className="mt-3 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Tanggal order, PO, dan run difilter oleh API. Tanggal receipt dan
          movement difilter dari seluruh halaman histori yang dimuat. Gudang
          berlaku untuk order, receipt, dan movement; PO tidak menyimpan gudang.
        </p>
      </section>

      {loading && (
        <p role="status" className="rounded-md bg-light-surface-container-low p-3 text-sm dark:bg-dark-surface-container">
          Memuat histori terbaru dari backend...
        </p>
      )}

      {!loading && failedEndpointCount > 0 && (
        <section
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <h2 className="font-semibold">
            {successfulEndpointCount > 0
              ? "Laporan dimuat sebagian"
              : "Histori tidak dapat dimuat"}
          </h2>
          <p className="mt-1">
            {successfulEndpointCount > 0
              ? "Bagian yang berhasil dimuat ditampilkan; endpoint gagal tidak dianggap sebagai data kosong."
              : "Tidak ada endpoint histori yang berhasil dimuat."}
          </p>
          <ul className="mt-2 list-inside list-disc">
            {Object.entries(errors).map(([key, message]) => (
              <li key={key}>{message}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="Order"
          value={data.orders === null ? "--" : String(visibleOrders.length)}
        />
        <Stat
          label="Shipment"
          value={data.orders === null ? "--" : String(shippedOrders.length)}
        />
        <Stat
          label="Dibatalkan"
          value={
            data.orders === null
              ? "--"
              : String(visibleOrders.filter((order) => order.status === "cancelled").length)
          }
        />
        <Stat
          label="Unit dikirim"
          value={data.orders === null ? "--" : String(shippedQty)}
        />
        <Stat
          label="PO terbuka"
          value={data.purchaseOrders === null ? "--" : String(openPoCount)}
        />
        <Stat
          label="Unit diterima"
          value={data.receipts === null ? "--" : String(receivedQty)}
        />
      </section>

      {data.movements !== null && (
        <section className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
          <h2 className="font-title text-title-md">Stock movement terakhir</h2>
          {latestMovement ? (
            <p className="mt-2 text-sm">
              {latestMovement.sku} · {latestMovement.warehouse} ·{" "}
              {latestMovement.movement_type} ·{" "}
              {latestMovement.quantity > 0 ? "+" : ""}
              {latestMovement.quantity} · {formatDate(latestMovement.moved_at)}
            </p>
          ) : (
            <p className="mt-2 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Tidak ada movement yang cocok dengan filter.
            </p>
          )}
        </section>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <ReportSection
          title="Customer orders"
          description="Histori persisten dengan pelanggan, tanggal, status, gudang, SKU, dan kuantitas."
        >
          {loading && data.orders === null ? (
            <EmptyState>Memuat data order...</EmptyState>
          ) : data.orders === null ? (
            <ErrorState message={errors.orders ?? "Endpoint order gagal."} />
          ) : visibleOrders.length === 0 ? (
            <EmptyState>Tidak ada order yang cocok dengan filter.</EmptyState>
          ) : (
            <div className="space-y-3">
              {visibleOrders.map((order) => (
                <article key={order.id} className="rounded-md border border-light-outline-variant p-3 dark:border-dark-outline-variant">
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">Order #{order.id} · {order.customer_name}</h3>
                      <time className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatDate(order.created_at)}
                      </time>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${statusPill(order.status)}`}>
                      {ORDER_STATUS_LABELS[order.status]}
                    </span>
                  </header>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[22rem] text-left text-sm">
                      <thead>
                        <tr className="border-b border-light-outline-variant text-xs dark:border-dark-outline-variant">
                          <th className="py-2 pr-3">Gudang</th>
                          <th className="py-2 pr-3">SKU</th>
                          <th className="py-2 text-right">Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {order.items.map((item) => (
                          <tr key={item.id}>
                            <td className="py-2 pr-3">{item.warehouse}</td>
                            <td className="py-2 pr-3 font-mono">{item.sku}</td>
                            <td className="py-2 text-right tabular-nums">{item.qty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </article>
              ))}
            </div>
          )}
        </ReportSection>

        <ReportSection
          title="Purchase orders"
          description="Item PO, jumlah dipesan/diterima, dan receipt terkait dari detail PO."
        >
          {loading && data.purchaseOrders === null ? (
            <EmptyState>Memuat data purchase order...</EmptyState>
          ) : data.purchaseOrders === null ? (
            <ErrorState message={errors.purchaseOrders ?? "Endpoint purchase order gagal."} />
          ) : visiblePurchaseOrders.length === 0 ? (
            <EmptyState>Tidak ada PO yang cocok dengan filter.</EmptyState>
          ) : (
            <div className="space-y-3">
              {visiblePurchaseOrders.map((order) => (
                <article key={order.id} className="rounded-md border border-light-outline-variant p-3 dark:border-dark-outline-variant">
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">
                        PO #{order.id} · {order.supplier_name || `Supplier ${order.supplier_id}`}
                      </h3>
                      <time className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatDate(order.created_at)}
                      </time>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${statusPill(order.status)}`}>
                      {PO_STATUS_LABELS[order.status]}
                    </span>
                  </header>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[24rem] text-left text-sm">
                      <thead>
                        <tr className="border-b border-light-outline-variant text-xs dark:border-dark-outline-variant">
                          <th className="py-2 pr-3">SKU</th>
                          <th className="py-2 pr-3 text-right">Dipesan</th>
                          <th className="py-2 text-right">Diterima</th>
                        </tr>
                      </thead>
                      <tbody>
                        {order.items.map((item) => (
                          <tr key={item.id}>
                            <td className="py-2 pr-3 font-mono">{item.sku}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{item.ordered_qty}</td>
                            <td className="py-2 text-right tabular-nums">{item.received_qty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    type="button"
                    onClick={() => void togglePurchaseOrderDetail(order.id)}
                    className="mt-3 text-sm font-semibold text-light-primary underline dark:text-dark-primary print:hidden"
                  >
                    {selectedPoId === order.id ? "Tutup detail receipt" : "Lihat receipt terkait"}
                  </button>
                  {selectedPoId === order.id && (
                    <div className="mt-3 border-t border-light-outline-variant pt-3 dark:border-dark-outline-variant">
                      {poDetailLoading ? (
                        <p className="text-sm">Memuat detail PO...</p>
                      ) : poDetailError ? (
                        <ErrorState message={`GET /purchase-orders/${order.id}: ${poDetailError}`} />
                      ) : poDetail ? (
                        poDetail.receipts.length === 0 ? (
                          <EmptyState>PO ini belum memiliki Goods Receipt.</EmptyState>
                        ) : (
                          <ul className="space-y-2">
                            {poDetail.receipts.map((receipt) => (
                              <li key={receipt.id} className="rounded-md bg-light-surface-container-low p-3 text-sm dark:bg-dark-surface-container">
                                <div className="flex flex-wrap justify-between gap-2">
                                  <span>Receipt #{receipt.id} · {receipt.warehouse ?? "Gudang belum tercatat"}</span>
                                  <span className={`rounded-full px-2 py-0.5 text-xs ${statusPill(receipt.status)}`}>
                                    {RECEIPT_STATUS_LABELS[receipt.status]}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {formatDate(receipt.created_at)}
                                </p>
                                <p className="mt-2">
                                  {receipt.items.length
                                    ? receipt.items.map((item) => `${item.sku}: ${item.qty}`).join(" · ")
                                    : "Tidak ada item."}
                                </p>
                              </li>
                            ))}
                          </ul>
                        )
                      ) : null}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </ReportSection>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <ReportSection
          title="Goods receipts"
          description="Barang diterima dari endpoint receipt; unit total hanya menghitung receipt berstatus posted."
        >
          {loading && data.receipts === null ? (
            <EmptyState>Memuat Goods Receipt...</EmptyState>
          ) : data.receipts === null ? (
            <ErrorState message={errors.receipts ?? "Endpoint Goods Receipt gagal."} />
          ) : visibleReceipts.length === 0 ? (
            <EmptyState>Tidak ada receipt yang cocok dengan filter.</EmptyState>
          ) : (
            <div className="space-y-3">
              {visibleReceipts.map((receipt) => (
                <article key={receipt.id} className="rounded-md border border-light-outline-variant p-3 text-sm dark:border-dark-outline-variant">
                  <header className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">
                        Receipt #{receipt.id} · PO #{receipt.purchase_order_id}
                      </h3>
                      <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {receipt.warehouse ?? "Gudang belum tercatat"} · {formatDate(receipt.created_at)}
                      </p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${statusPill(receipt.status)}`}>
                      {RECEIPT_STATUS_LABELS[receipt.status]}
                    </span>
                  </header>
                  <ul className="mt-2 divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {receipt.items.length === 0 ? (
                      <li className="py-2 text-light-on-surface-variant">Tidak ada item.</li>
                    ) : receipt.items.map((item) => (
                      <li key={item.id} className="flex justify-between gap-3 py-2">
                        <span className="font-mono">{item.sku}</span>
                        <span className="tabular-nums">{item.qty}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </ReportSection>

        <ReportSection
          title="Stock movements"
          description="Perubahan fisik stok terbaru dari ledger persisten."
        >
          {loading && data.movements === null ? (
            <EmptyState>Memuat stock movement...</EmptyState>
          ) : data.movements === null ? (
            <ErrorState message={errors.movements ?? "Endpoint stock movement gagal."} />
          ) : visibleMovements.length === 0 ? (
            <EmptyState>Tidak ada stock movement yang cocok dengan filter.</EmptyState>
          ) : (
            <div className="space-y-2">
              {visibleMovements.map((movement) => (
                <article key={movement.id} className="rounded-md border border-light-outline-variant p-3 text-sm dark:border-dark-outline-variant">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">
                        {movement.sku} · {movement.warehouse}
                      </h3>
                      <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {movement.movement_type} · {formatDate(movement.moved_at)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums">
                      {movement.quantity > 0 ? "+" : ""}{movement.quantity}
                    </span>
                  </div>
                  <p className="mt-2 break-words">{movement.reason}</p>
                  {(movement.order_item_id !== null ||
                    movement.goods_receipt_item_id !== null) && (
                    <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {movement.order_item_id !== null && `Order item #${movement.order_item_id}`}
                      {movement.order_item_id !== null &&
                        movement.goods_receipt_item_id !== null &&
                        " · "}
                      {movement.goods_receipt_item_id !== null &&
                        `Receipt item #${movement.goods_receipt_item_id}`}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </ReportSection>
      </div>

      <ReportSection
        title="Agent runs"
        description="Status dan jumlah run dari histori AgentRun yang tersimpan di backend."
      >
        {loading && data.runs === null ? (
          <EmptyState>Memuat histori agent run...</EmptyState>
        ) : data.runs === null ? (
          <ErrorState message={errors.runs ?? "Endpoint agent run gagal."} />
        ) : visibleRuns.length === 0 ? (
          <EmptyState>Tidak ada agent run yang cocok dengan filter.</EmptyState>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              {[...new Set(visibleRuns.map((run) => run.status))].map((status) => (
                <span key={status} className={`rounded-full px-2.5 py-1 text-xs ${statusPill(status)}`}>
                  {status.replaceAll("_", " ")}: {visibleRuns.filter((run) => run.status === status).length}
                </span>
              ))}
            </div>
            <div className="space-y-2">
              {visibleRuns.map((run) => (
                <article key={run.run_id} className="rounded-md border border-light-outline-variant p-3 dark:border-dark-outline-variant">
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-all font-mono text-sm">{run.run_id}</h3>
                      <p className="mt-1 break-words text-sm">{run.task}</p>
                      <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatDate(run.created_at)} · {run.trace_step_count} trace step
                        {run.trace_step_count === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${statusPill(run.status)}`}>
                      {run.status.replaceAll("_", " ")}
                    </span>
                  </header>
                  <button
                    type="button"
                    onClick={() => void toggleRunDetail(run.run_id)}
                    className="mt-2 text-sm font-semibold text-light-primary underline dark:text-dark-primary print:hidden"
                  >
                    {selectedRunId === run.run_id ? "Tutup trace" : "Lihat trace"}
                  </button>
                  {selectedRunId === run.run_id && (
                    <div className="mt-3 border-t border-light-outline-variant pt-3 dark:border-dark-outline-variant">
                      {runDetailLoading ? (
                        <p className="text-sm">Memuat trace run...</p>
                      ) : runDetailError ? (
                        <ErrorState message={`GET /runs/${run.run_id}: ${runDetailError}`} />
                      ) : runDetail ? (
                        <div className="space-y-2">
                          <p className="text-sm">
                            Status detail: <strong>{runDetail.status}</strong>
                          </p>
                          {runDetail.answer && (
                            <p className="text-sm">{runDetail.answer}</p>
                          )}
                          {runDetail.error && (
                            <p className="text-sm text-light-error dark:text-dark-error">
                              {runDetail.error}
                            </p>
                          )}
                          {runDetail.trace.map((step) => (
                            <article key={`${step.run_id}-${step.step}`} className="rounded-md bg-light-surface-container-low p-3 text-sm dark:bg-dark-surface-container">
                              <div className="flex flex-wrap justify-between gap-2">
                                <span>Langkah {step.step} · {step.action}</span>
                                <span className={`rounded-full px-2 py-0.5 text-xs ${statusPill(step.status)}`}>
                                  {step.status}
                                </span>
                              </div>
                              <div className="mt-2 grid gap-2 md:grid-cols-2">
                                <div>
                                  <p className="text-xs font-semibold">Input</p>
                                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs">
                                    {jsonLabel(step.input)}
                                  </pre>
                                </div>
                                <div>
                                  <p className="text-xs font-semibold">Observation</p>
                                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs">
                                    {jsonLabel(step.observation)}
                                  </pre>
                                </div>
                              </div>
                            </article>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </ReportSection>

      {loadedAt && failedEndpointCount > 0 && (
        <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Download mencakup hanya endpoint yang berhasil dimuat pada {formatDate(loadedAt)}.
        </p>
      )}
    </main>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-md bg-light-error-container p-3 text-sm text-light-error dark:bg-dark-error-container dark:text-dark-error">
      {message}
    </p>
  );
}
