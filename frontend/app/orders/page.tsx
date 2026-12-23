"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const PAGE_SIZE = 50;

type OrderStatus = "draft" | "confirmed" | "shipped" | "cancelled";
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
type InventoryRow = {
  sku: string;
  name: string;
  warehouse: string;
  current_stock: number;
  active_reserved_stock: number;
  available_stock: number;
  min_stock: number;
  supplier: string | null;
};
type ResourceStatus = { id: number; status: string };
type DraftItem = { inventoryKey: string; qty: string };
type OrderAction = "confirm" | "ship" | "cancel";

const STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Draft",
  confirmed: "Dikonfirmasi",
  shipped: "Dikirim",
  cancelled: "Dibatalkan",
};

class ApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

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

function isOrderItem(value: unknown): value is OrderItem {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.sku === "string" &&
    typeof value.warehouse === "string" &&
    typeof value.qty === "number"
  );
}

function isCustomerOrder(value: unknown): value is CustomerOrder {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.customer_name === "string" &&
    isOrderStatus(value.status) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string" &&
    Array.isArray(value.items) &&
    value.items.every(isOrderItem)
  );
}

function isInventoryRow(value: unknown): value is InventoryRow {
  return (
    isRecord(value) &&
    typeof value.sku === "string" &&
    typeof value.name === "string" &&
    typeof value.warehouse === "string" &&
    typeof value.current_stock === "number" &&
    typeof value.active_reserved_stock === "number" &&
    typeof value.available_stock === "number" &&
    typeof value.min_stock === "number" &&
    (typeof value.supplier === "string" || value.supplier === null)
  );
}

function isResourceStatus(value: unknown): value is ResourceStatus {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.status === "string"
  );
}

function apiErrorMessage(payload: unknown, statusCode: number): string {
  let detail = "";
  if (isRecord(payload)) {
    if (typeof payload.detail === "string") {
      detail = payload.detail;
    } else if (isRecord(payload.detail) && typeof payload.detail.error === "string") {
      detail = payload.detail.error;
    } else if (Array.isArray(payload.detail)) {
      detail = payload.detail
        .map((item) => {
          if (!isRecord(item) || typeof item.msg !== "string") {
            return String(item);
          }
          const location = Array.isArray(item.loc)
            ? `${item.loc.join(".")}: `
            : "";
          return `${location}${item.msg}`;
        })
        .join("; ");
    }
  }
  if (!detail) detail = `Permintaan gagal (HTTP ${statusCode}).`;
  if (statusCode === 422) return `Input tidak valid: ${detail}`;
  if (statusCode === 404) return `Data tidak ditemukan: ${detail}`;
  if (statusCode === 409) {
    return /stok|inventory|reservasi|stock/i.test(detail)
      ? `Konflik stok: ${detail}`
      : `Konflik status: ${detail}`;
  }
  return detail;
}

async function requestJson<T>(
  path: string,
  init: RequestInit | undefined,
  isExpected: (value: unknown) => value is T,
  invalidMessage: string,
): Promise<T> {
  const response = await fetch(`${API}${path}`, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(apiErrorMessage(payload, response.status), response.status);
  }
  if (!isExpected(payload)) {
    throw new Error(invalidMessage);
  }
  return payload;
}

function requestOrdersPage(offset: number): Promise<CustomerOrder[]> {
  return requestJson(
    `/orders?limit=${PAGE_SIZE}&offset=${offset}`,
    undefined,
    (value): value is CustomerOrder[] =>
      Array.isArray(value) && value.every(isCustomerOrder),
    "Response daftar order dari server tidak valid.",
  );
}

function requestInventoryRows(): Promise<InventoryRow[]> {
  return requestJson(
    "/inventory",
    undefined,
    (value): value is InventoryRow[] =>
      Array.isArray(value) && value.every(isInventoryRow),
    "Response stok dari server tidak valid.",
  );
}

function inventoryKey(row: Pick<InventoryRow, "sku" | "warehouse">): string {
  return JSON.stringify([row.sku, row.warehouse]);
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function statusStyle(status: OrderStatus): string {
  if (status === "confirmed") return "bg-brand-indigo/10 text-brand-indigo";
  if (status === "shipped") return "bg-success-container text-on-success-container";
  if (status === "cancelled") {
    return "bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error";
  }
  return "bg-warning-container text-on-warning-container";
}

function stockRows(
  inventory: InventoryRow[],
  sku: string,
  warehouse: string,
): InventoryRow[] {
  return inventory.filter(
    (row) => row.sku === sku && row.warehouse === warehouse,
  );
}

function allowedActions(status: OrderStatus): OrderAction[] {
  if (status === "draft") return ["confirm", "cancel"];
  if (status === "confirmed") return ["ship", "cancel"];
  return [];
}

function actionLabel(action: OrderAction): string {
  if (action === "confirm") return "Konfirmasi";
  if (action === "ship") return "Kirim";
  return "Batalkan";
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | OrderStatus>("all");
  const [search, setSearch] = useState("");

  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [inventoryError, setInventoryError] = useState("");

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<CustomerOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [draftItems, setDraftItems] = useState<DraftItem[]>([
    { inventoryKey: "", qty: "1" },
  ]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [activeAction, setActiveAction] = useState<OrderAction | null>(null);
  const [actionError, setActionError] = useState("");

  const listRequestInFlight = useRef(false);
  const inventoryRequestInFlight = useRef(false);
  const createRequestInFlight = useRef(false);
  const actionRequestInFlight = useRef(false);

  const loadOrders = useCallback(
    async (offset = 0, append = false): Promise<boolean> => {
      if (listRequestInFlight.current) return false;
      listRequestInFlight.current = true;
      try {
        const page = await requestOrdersPage(offset);
        setOrders((current) => (append ? [...current, ...page] : page));
        setHasMore(page.length === PAGE_SIZE);
        setOrdersError("");
        return true;
      } catch (error) {
        setOrdersError(
          error instanceof Error ? error.message : "Gagal memuat daftar order.",
        );
        return false;
      } finally {
        listRequestInFlight.current = false;
        setOrdersLoading(false);
        setLoadingMore(false);
      }
    },
    [],
  );

  const loadInventory = useCallback(async (): Promise<boolean> => {
    if (inventoryRequestInFlight.current) return false;
    inventoryRequestInFlight.current = true;
    try {
      const rows = await requestInventoryRows();
      setInventory(rows);
      setInventoryError("");
      return true;
    } catch (error) {
      setInventoryError(
        error instanceof Error ? error.message : "Gagal memuat data stok.",
      );
      return false;
    } finally {
      inventoryRequestInFlight.current = false;
      setInventoryLoading(false);
    }
  }, []);

  const loadOrderDetail = useCallback(async (orderId: number) => {
    setSelectedOrderId(orderId);
    setSelectedOrder(null);
    setDetailLoading(true);
    setDetailError("");
    try {
      const order = await requestJson(
        `/orders/${orderId}`,
        undefined,
        isCustomerOrder,
        "Response detail order dari server tidak valid.",
      );
      setSelectedOrder(order);
      return order;
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Gagal memuat detail order.",
      );
      return null;
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    requestOrdersPage(0)
      .then((page) => {
        if (!active) return;
        setOrders(page);
        setHasMore(page.length === PAGE_SIZE);
        setOrdersError("");
      })
      .catch((error: unknown) => {
        if (active) {
          setOrdersError(
            error instanceof Error
              ? error.message
              : "Gagal memuat daftar order.",
          );
        }
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });
    requestInventoryRows()
      .then((rows) => {
        if (!active) return;
        setInventory(rows);
        setInventoryError("");
      })
      .catch((error: unknown) => {
        if (active) {
          setInventoryError(
            error instanceof Error ? error.message : "Gagal memuat data stok.",
          );
        }
      })
      .finally(() => {
        if (active) setInventoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const inventoryCounts = new Map<string, number>();
  for (const row of inventory) {
    const key = inventoryKey(row);
    inventoryCounts.set(key, (inventoryCounts.get(key) ?? 0) + 1);
  }
  const selectableInventory = inventory.filter(
    (row) => inventoryCounts.get(inventoryKey(row)) === 1,
  );
  const filteredOrders = orders.filter((order) => {
    const matchesStatus =
      statusFilter === "all" || order.status === statusFilter;
    const matchesSearch =
      !search ||
      `${order.id} ${order.customer_name}`
        .toLowerCase()
        .includes(search.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  function refreshOrders() {
    setOrdersLoading(true);
    setOrdersError("");
    void loadOrders();
  }

  function refreshInventory() {
    setInventoryLoading(true);
    setInventoryError("");
    void loadInventory();
  }

  async function createDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createRequestInFlight.current) return;
    setCreateError("");
    setSuccessMessage("");
    const lines = draftItems.map((item) => {
      const stock = selectableInventory.find(
        (row) => inventoryKey(row) === item.inventoryKey,
      );
      return {
        sku: stock?.sku ?? "",
        warehouse: stock?.warehouse ?? "",
        qty: Number(item.qty),
      };
    });
    if (
      !customerName.trim() ||
      lines.length === 0 ||
      lines.some(
        (item) =>
          !item.sku ||
          !item.warehouse ||
          !Number.isInteger(item.qty) ||
          item.qty < 1,
      )
    ) {
      setCreateError(
        "Isi nama pelanggan, pilih stok barang/gudang untuk setiap item, dan masukkan kuantitas bulat minimal 1.",
      );
      return;
    }

    createRequestInFlight.current = true;
    setCreating(true);
    try {
      const created = await requestJson(
        "/orders",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customer_name: customerName.trim(),
            items: lines,
          }),
        },
        isResourceStatus,
        "Response pembuatan order dari server tidak valid.",
      );
      if (created.status !== "draft") {
        throw new Error("Server tidak mengembalikan order berstatus draft.");
      }
      setSuccessMessage(`Draft order #${created.id} berhasil dibuat.`);
      setCustomerName("");
      setDraftItems([{ inventoryKey: "", qty: "1" }]);
      setOrdersLoading(true);
      await loadOrders();
      await loadOrderDetail(created.id);
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : "Gagal membuat draft order.",
      );
    } finally {
      createRequestInFlight.current = false;
      setCreating(false);
    }
  }

  async function performAction(action: OrderAction) {
    if (
      actionRequestInFlight.current ||
      !selectedOrder ||
      !allowedActions(selectedOrder.status).includes(action)
    ) {
      return;
    }
    actionRequestInFlight.current = true;
    setActiveAction(action);
    setActionError("");
    setSuccessMessage("");
    const orderId = selectedOrder.id;
    try {
      const result = await requestJson(
        `/orders/${orderId}/${action}`,
        { method: "POST" },
        isResourceStatus,
        "Response perubahan status order tidak valid.",
      );
      const expectedStatus: OrderStatus =
        action === "confirm"
          ? "confirmed"
          : action === "ship"
            ? "shipped"
            : "cancelled";
      if (result.id !== orderId || result.status !== expectedStatus) {
        throw new Error("Server mengembalikan status order yang tidak sesuai.");
      }
      setSuccessMessage(`Order #${orderId}: ${STATUS_LABELS[expectedStatus]}.`);
      setOrdersLoading(true);
      setInventoryLoading(true);
      await Promise.all([
        loadOrders(),
        loadOrderDetail(orderId),
        loadInventory(),
      ]);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Gagal memperbarui order.",
      );
      if (error instanceof ApiError && error.statusCode === 409) {
        setOrdersLoading(true);
        setInventoryLoading(true);
        await Promise.all([
          loadOrders(),
          loadOrderDetail(orderId),
          loadInventory(),
        ]);
      }
    } finally {
      actionRequestInFlight.current = false;
      setActiveAction(null);
    }
  }

  function addDraftItem() {
    setDraftItems((items) => [...items, { inventoryKey: "", qty: "1" }]);
  }

  function updateDraftItem(index: number, patch: Partial<DraftItem>) {
    setDraftItems((items) =>
      items.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function removeDraftItem(index: number) {
    setDraftItems((items) => items.filter((_, current) => current !== index));
  }

  const inputClass =
    "w-full min-w-0 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:ring-2 focus:ring-brand-indigo disabled:opacity-50";

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
            Customer Orders
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Buat draft dan jalankan transisi order melalui service backend.
          </p>
        </div>
        <button
          type="button"
          onClick={refreshOrders}
          disabled={ordersLoading || activeAction !== null}
          className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant px-3 py-2 font-label text-label-md text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
        >
          {ordersLoading ? "Memuat order…" : "Muat ulang"}
        </button>
      </header>

      {successMessage && (
        <p
          className="rounded-md bg-success-container px-4 py-3 font-body text-body-sm text-on-success-container"
          role="status"
        >
          {successMessage}
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="min-w-0 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Daftar order
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Order persisten terbaru dari backend.
              </p>
            </div>
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {orders.length} dimuat
            </span>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Cari order
              </span>
              <input
                className={inputClass}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="ID atau nama pelanggan"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Status
              </span>
              <select
                className={inputClass}
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as "all" | OrderStatus)
                }
              >
                <option value="all">Semua status</option>
                <option value="draft">Draft</option>
                <option value="confirmed">Dikonfirmasi</option>
                <option value="shipped">Dikirim</option>
                <option value="cancelled">Dibatalkan</option>
              </select>
            </label>
          </div>

          {ordersError && (
            <p
              className="mb-3 rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-body-sm text-light-error dark:text-dark-error"
              role="alert"
            >
              {ordersError}
            </p>
          )}
          {ordersLoading && orders.length === 0 ? (
            <p className="py-8 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Memuat order…
            </p>
          ) : filteredOrders.length === 0 ? (
            <p className="py-8 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {ordersError ? "Daftar order tidak dapat dimuat." : "Belum ada order yang cocok."}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {filteredOrders.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    onClick={() => void loadOrderDetail(order.id)}
                    aria-current={selectedOrderId === order.id ? "true" : undefined}
                    className={`w-full rounded-md border p-3 text-left transition-colors ${
                      selectedOrderId === order.id
                        ? "border-brand-indigo bg-brand-indigo/5"
                        : "border-light-outline-variant dark:border-dark-outline-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                        #{order.id} · {order.customer_name}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-1 font-label text-label-sm ${statusStyle(order.status)}`}
                      >
                        {STATUS_LABELS[order.status]}
                      </span>
                    </span>
                    <span className="mt-2 flex flex-wrap justify-between gap-2 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span>{order.items.length} item</span>
                      <time dateTime={order.created_at}>
                        {dateLabel(order.created_at)}
                      </time>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {hasMore && (
            <button
              type="button"
              onClick={() => {
                setLoadingMore(true);
                void loadOrders(orders.length, true);
              }}
              disabled={loadingMore || ordersLoading}
              className="mt-4 w-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant px-3 py-2 font-label text-label-md disabled:opacity-50"
            >
              {loadingMore ? "Memuat…" : "Muat order lebih banyak"}
            </button>
          )}
        </section>

        <section className="min-w-0 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest p-4 shadow-sm sm:p-5">
          <h3 className="mb-4 font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Detail order
          </h3>
          {detailLoading ? (
            <p className="py-8 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Memuat detail…
            </p>
          ) : detailError ? (
            <p
              className="rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-body-sm text-light-error dark:text-dark-error"
              role="alert"
            >
              {detailError}
            </p>
          ) : selectedOrder ? (
            <div className="flex flex-col gap-4">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <OrderDetail label="Order ID" value={`#${selectedOrder.id}`} />
                <OrderDetail
                  label="Pelanggan"
                  value={selectedOrder.customer_name}
                />
                <OrderDetail
                  label="Dibuat"
                  value={dateLabel(selectedOrder.created_at)}
                />
                <OrderDetail
                  label="Diperbarui"
                  value={dateLabel(selectedOrder.updated_at)}
                />
              </dl>
              <div>
                <h4 className="mb-2 font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Item
                </h4>
                <div className="flex flex-col gap-2">
                  {selectedOrder.items.map((item) => {
                    const matches = stockRows(
                      inventory,
                      item.sku,
                      item.warehouse,
                    );
                    return (
                      <article
                        key={item.id}
                        className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                            <span className="font-mono">{item.sku}</span> ·{" "}
                            {item.warehouse}
                          </span>
                          <span className="font-mono text-light-on-surface dark:text-dark-on-surface">
                            Qty {item.qty}
                          </span>
                        </div>
                        <InventorySnapshot matches={matches} />
                      </article>
                    );
                  })}
                </div>
              </div>

              {actionError && (
                <p
                  className="rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-body-sm text-light-error dark:text-dark-error"
                  role="alert"
                >
                  {actionError}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {allowedActions(selectedOrder.status).map((action) => (
                  <button
                    key={action}
                    type="button"
                    onClick={() => void performAction(action)}
                    disabled={activeAction !== null}
                    className={`rounded-md px-4 py-2 font-label text-label-md disabled:opacity-50 ${
                      action === "confirm"
                        ? "bg-brand-indigo text-white"
                        : action === "ship"
                          ? "bg-success-container text-on-success-container"
                          : "border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface"
                    }`}
                  >
                    {activeAction === action
                      ? "Memproses…"
                      : actionLabel(action)}
                  </button>
                ))}
                {allowedActions(selectedOrder.status).length === 0 && (
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Tidak ada transisi lanjutan untuk status{" "}
                    {STATUS_LABELS[selectedOrder.status]}.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="py-8 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Pilih order dari daftar untuk melihat item dan transisinya.
            </p>
          )}
        </section>
      </div>

      <section className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Buat draft order
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Konfirmasi akan memeriksa stok kembali di backend dan membuat
              reservasi secara transaksional.
            </p>
          </div>
          {inventoryError && (
            <button
              type="button"
              onClick={refreshInventory}
              disabled={inventoryLoading}
              className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant px-3 py-2 font-label text-label-sm disabled:opacity-50"
            >
              {inventoryLoading ? "Memuat stok…" : "Coba muat stok"}
            </button>
          )}
        </div>

        {inventoryError && (
          <p
            className="mb-4 rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-body-sm text-light-error dark:text-dark-error"
            role="alert"
          >
            Gagal membaca stok: {inventoryError}
          </p>
        )}
        {!inventoryLoading && inventory.length === 0 && !inventoryError && (
          <p className="mb-4 rounded-md bg-warning-container p-3 text-body-sm text-on-warning-container">
            Belum ada baris inventory untuk memilih SKU dan gudang.
          </p>
        )}

        <form onSubmit={createDraft} className="flex flex-col gap-4">
          <label className="flex max-w-xl flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Nama pelanggan
            </span>
            <input
              className={inputClass}
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
              required
              disabled={creating}
              placeholder="Nama pelanggan"
            />
          </label>

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                Item order
              </h4>
              <button
                type="button"
                onClick={addDraftItem}
                disabled={creating || selectableInventory.length === 0}
                className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant px-3 py-2 font-label text-label-sm disabled:opacity-50"
              >
                Tambah item
              </button>
            </div>
            {inventory.length > selectableInventory.length && (
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Baris SKU/gudang yang duplikat tidak ditawarkan karena target stoknya ambigu.
              </p>
            )}
            {draftItems.map((item, index) => {
              const selectedInventory = selectableInventory.find(
                (row) => inventoryKey(row) === item.inventoryKey,
              );
              return (
                <div
                  key={index}
                  className="grid grid-cols-1 gap-3 rounded-md border border-light-outline-variant dark:border-dark-outline-variant p-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end"
                >
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      SKU · Gudang
                    </span>
                    <select
                      className={inputClass}
                      value={item.inventoryKey}
                      onChange={(event) =>
                        updateDraftItem(index, {
                          inventoryKey: event.target.value,
                        })
                      }
                      required
                      disabled={
                        creating ||
                        inventoryLoading ||
                        selectableInventory.length === 0
                      }
                    >
                      <option value="">Pilih SKU dan gudang</option>
                      {selectableInventory.map((row) => (
                        <option
                          key={inventoryKey(row)}
                          value={inventoryKey(row)}
                        >
                          {row.sku} · {row.name} · {row.warehouse}
                        </option>
                      ))}
                    </select>
                    {selectedInventory && (
                      <InventorySnapshot matches={[selectedInventory]} />
                    )}
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Kuantitas
                    </span>
                    <input
                      className={inputClass}
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={item.qty}
                      onChange={(event) =>
                        updateDraftItem(index, { qty: event.target.value })
                      }
                      disabled={creating}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => removeDraftItem(index)}
                    disabled={creating || draftItems.length === 1}
                    className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant px-3 py-2 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface disabled:opacity-40"
                    aria-label={`Hapus item ${index + 1}`}
                  >
                    Hapus
                  </button>
                </div>
              );
            })}
          </div>

          {createError && (
            <p
              className="rounded-md bg-light-error-container dark:bg-dark-error-container p-3 text-body-sm text-light-error dark:text-dark-error"
              role="alert"
            >
              {createError}
            </p>
          )}
          <div>
            <button
              type="submit"
              disabled={
                creating ||
                inventoryLoading ||
                selectableInventory.length === 0
              }
              className="rounded-md bg-gradient-to-r from-brand-indigo to-brand-violet px-5 py-2.5 font-label text-label-md text-white disabled:opacity-50"
            >
              {creating ? "Membuat draft…" : "Buat draft order"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function OrderDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-light-surface-container-low dark:bg-dark-surface-container p-3">
      <dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {label}
      </dt>
      <dd className="break-words font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
        {value}
      </dd>
    </div>
  );
}

function InventorySnapshot({ matches }: { matches: InventoryRow[] }) {
  if (matches.length === 0) {
    return (
      <p className="mt-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        Stok fisik/reservasi tidak tersedia untuk kombinasi ini.
      </p>
    );
  }
  if (matches.length > 1) {
    return (
      <p className="mt-2 text-body-sm text-light-error dark:text-dark-error">
        Data inventory untuk SKU/gudang ini ambigu ({matches.length} baris); stok tidak diringkas.
      </p>
    );
  }
  const row = matches[0];
  return (
    <dl className="mt-2 grid grid-cols-3 gap-2 text-body-sm">
      <Metric label="Fisik" value={row.current_stock} />
      <Metric label="Reservasi aktif" value={row.active_reserved_stock} />
      <Metric label="Tersedia" value={row.available_stock} />
    </dl>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded bg-light-surface-container-low dark:bg-dark-surface-container p-2">
      <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {label}
      </dt>
      <dd className="font-mono text-light-on-surface dark:text-dark-on-surface">
        {value}
      </dd>
    </div>
  );
}
