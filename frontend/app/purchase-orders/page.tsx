"use client";

import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const PAGE_SIZE = 50;

type PurchaseOrderStatus =
  | "draft"
  | "approved"
  | "ordered"
  | "partially_received"
  | "received"
  | "cancelled";
type ReceiptStatus = "draft" | "posted" | "cancelled";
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
type GoodsReceiptItem = {
  id: number;
  purchase_order_item_id: number;
  sku: string;
  qty: number;
};
type GoodsReceipt = {
  id: number;
  purchase_order_id: number;
  status: ReceiptStatus;
  received_at: string;
  created_at: string;
  items: GoodsReceiptItem[];
};
type Supplier = { id: number; name: string };
type Product = { id: number; sku: string; name: string };
type InventoryRow = {
  sku: string;
  warehouse: string;
  current_stock: number;
  active_reserved_stock: number;
  available_stock: number;
};
type DraftPoItem = { sku: string; ordered_qty: string };
type ResourceStatus = { id: number; status: string };
type PoAction = "approve" | "place" | "cancel";

const STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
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

function isPurchaseOrderStatus(value: unknown): value is PurchaseOrderStatus {
  return (
    value === "draft" ||
    value === "approved" ||
    value === "ordered" ||
    value === "partially_received" ||
    value === "received" ||
    value === "cancelled"
  );
}

function isPurchaseOrderItem(value: unknown): value is PurchaseOrderItem {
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
    isPurchaseOrderStatus(value.status) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string" &&
    (typeof value.approved_at === "string" || value.approved_at === null) &&
    (typeof value.ordered_at === "string" || value.ordered_at === null) &&
    Array.isArray(value.items) &&
    value.items.every(isPurchaseOrderItem)
  );
}

function isReceiptStatus(value: unknown): value is ReceiptStatus {
  return value === "draft" || value === "posted" || value === "cancelled";
}

function isGoodsReceiptItem(value: unknown): value is GoodsReceiptItem {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.purchase_order_item_id === "number" &&
    typeof value.sku === "string" &&
    typeof value.qty === "number"
  );
}

function isGoodsReceipt(value: unknown): value is GoodsReceipt {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.purchase_order_id === "number" &&
    isReceiptStatus(value.status) &&
    typeof value.received_at === "string" &&
    typeof value.created_at === "string" &&
    Array.isArray(value.items) &&
    value.items.every(isGoodsReceiptItem)
  );
}

function isResourceStatus(value: unknown): value is ResourceStatus {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.status === "string"
  );
}

function isSupplier(value: unknown): value is Supplier {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.name === "string"
  );
}

function isProduct(value: unknown): value is Product {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.sku === "string" &&
    typeof value.name === "string"
  );
}

function isInventoryRow(value: unknown): value is InventoryRow {
  return (
    isRecord(value) &&
    typeof value.sku === "string" &&
    typeof value.warehouse === "string" &&
    typeof value.current_stock === "number" &&
    typeof value.active_reserved_stock === "number" &&
    typeof value.available_stock === "number"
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
        .map((item) =>
          isRecord(item) && typeof item.msg === "string" ? item.msg : "",
        )
        .filter(Boolean)
        .join("; ");
    }
  }
  const lowered = detail.toLowerCase();
  if (statusCode === 404) return detail || "Data yang diminta tidak ditemukan.";
  if (statusCode === 409) {
    if (/penerimaan|receipt|diterima|melebihi/.test(lowered)) {
      return `Konflik penerimaan: ${detail || "operasi penerimaan tidak dapat dilakukan."}`;
    }
    if (/inventory|stok|gudang/.test(lowered)) {
      return `Konflik inventory: ${detail || "target inventory tidak valid."}`;
    }
    return `Konflik status: ${detail || "status data sudah berubah."}`;
  }
  if (statusCode === 422) {
    if (/sudah diposting|sudah dibatalkan|status|transisi/.test(lowered)) {
      return `Konflik status: ${detail || "transisi tidak diizinkan."}`;
    }
    return `Input tidak valid: ${detail || "periksa kembali data yang dikirim."}`;
  }
  if (statusCode >= 500) {
    return `Kesalahan server (${statusCode}): ${detail || "permintaan gagal diproses."}`;
  }
  return detail || `Permintaan gagal (HTTP ${statusCode}).`;
}

async function apiRequest(url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError(
      "Tidak dapat terhubung ke server API. Periksa koneksi lalu coba lagi.",
      0,
    );
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(apiErrorMessage(payload, response.status), response.status);
  }
  return payload;
}

async function fetchPurchaseOrderPage(offset: number): Promise<PurchaseOrder[]> {
  const payload = await apiRequest(
    `${API}/purchase-orders?limit=${PAGE_SIZE}&offset=${offset}`,
  );
  if (!Array.isArray(payload) || !payload.every(isPurchaseOrder)) {
    throw new Error("Respons daftar purchase order memiliki format yang tidak valid.");
  }
  return payload;
}

type ReferenceData = {
  suppliers: Supplier[];
  products: Product[];
  inventory: InventoryRow[];
  errors: string[];
};

async function fetchReferenceData(): Promise<ReferenceData> {
  const results = await Promise.allSettled([
    apiRequest(`${API}/suppliers`),
    apiRequest(`${API}/products`),
    apiRequest(`${API}/inventory`),
  ]);
  const errors: string[] = [];
  let suppliers: Supplier[] = [];
  let products: Product[] = [];
  let inventory: InventoryRow[] = [];
  if (results[0].status === "fulfilled") {
    if (Array.isArray(results[0].value) && results[0].value.every(isSupplier)) {
      suppliers = results[0].value;
    } else {
      errors.push("Respons suppliers memiliki format yang tidak valid.");
    }
  } else {
    errors.push(results[0].reason instanceof Error ? results[0].reason.message : "Gagal memuat supplier.");
  }
  if (results[1].status === "fulfilled") {
    if (Array.isArray(results[1].value) && results[1].value.every(isProduct)) {
      products = results[1].value;
    } else {
      errors.push("Respons products memiliki format yang tidak valid.");
    }
  } else {
    errors.push(results[1].reason instanceof Error ? results[1].reason.message : "Gagal memuat produk.");
  }
  if (results[2].status === "fulfilled") {
    if (Array.isArray(results[2].value) && results[2].value.every(isInventoryRow)) {
      inventory = results[2].value;
    } else {
      errors.push("Respons inventory memiliki format yang tidak valid.");
    }
  } else {
    errors.push(results[2].reason instanceof Error ? results[2].reason.message : "Gagal memuat inventory.");
  }
  return { suppliers, products, inventory, errors };
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("id-ID", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function remainingQty(item: PurchaseOrderItem): number {
  return item.ordered_qty - item.received_qty;
}

function supplierLabel(order: PurchaseOrder): string {
  return order.supplier_name || `Nama supplier tidak tersedia (ID ${order.supplier_id})`;
}

function receiptWarehouses(
  items: PurchaseOrderItem[],
  inventory: InventoryRow[],
): string[] {
  if (items.length === 0) return [];
  const firstItemWarehouses = inventory
    .filter((row) => row.sku === items[0].sku)
    .filter(
      (row) =>
        inventory.filter(
          (other) => other.sku === row.sku && other.warehouse === row.warehouse,
        ).length === 1,
    )
    .map((row) => row.warehouse);
  return [...new Set(firstItemWarehouses)].filter((warehouse) =>
    items.every(
      (item) =>
        inventory.filter(
          (row) => row.sku === item.sku && row.warehouse === warehouse,
        ).length === 1,
    ),
  );
}

export default function PurchaseOrdersPage() {
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [activeReceipt, setActiveReceipt] = useState<GoodsReceipt | null>(null);
  const [pendingReceiptId, setPendingReceiptId] = useState<number | null>(null);
  const [activeReceiptWarehouse, setActiveReceiptWarehouse] = useState("");
  const [draftSupplierId, setDraftSupplierId] = useState("");
  const [draftItems, setDraftItems] = useState<DraftPoItem[]>([
    { sku: "", ordered_qty: "" },
  ]);
  const [receiptQtys, setReceiptQtys] = useState<Record<number, string>>({});
  const [selectedWarehouse, setSelectedWarehouse] = useState("");
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingReferences, setLoadingReferences] = useState(true);
  const [referenceError, setReferenceError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [listError, setListError] = useState("");
  const [formError, setFormError] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const loadPurchaseOrders = useCallback(
    async (nextOffset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoadingList(true);
      try {
        const payload = await fetchPurchaseOrderPage(nextOffset);
        setPurchaseOrders((current) =>
          append ? [...current, ...payload] : payload,
        );
        setOffset(nextOffset);
        setHasMore(payload.length === PAGE_SIZE);
        setListError("");
      } catch (error) {
        setListError(
          error instanceof Error ? error.message : "Gagal memuat purchase order.",
        );
      } finally {
        setLoadingList(false);
        setLoadingMore(false);
      }
    },
    [],
  );

  const loadReferences = useCallback(async () => {
    setLoadingReferences(true);
    const data = await fetchReferenceData();
    setSuppliers(data.suppliers);
    setProducts(data.products);
    setInventory(data.inventory);
    setReferenceError(data.errors.join(" "));
    setLoadingReferences(false);
  }, []);

  const loadPurchaseOrderDetail = useCallback(async (id: number) => {
    setSelectedOrderId(id);
    setSelectedOrder(null);
    setDetailError("");
    setLoadingDetail(true);
    try {
      const payload = await apiRequest(`${API}/purchase-orders/${id}`);
      if (!isPurchaseOrder(payload)) {
        throw new Error("Respons detail purchase order memiliki format yang tidak valid.");
      }
      setSelectedOrder(payload);
      setReceiptQtys({});
      setSelectedWarehouse("");
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Gagal memuat detail purchase order.",
      );
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const loadGoodsReceipt = useCallback(async (id: number) => {
    const payload = await apiRequest(`${API}/goods-receipts/${id}`);
    if (!isGoodsReceipt(payload)) {
      throw new Error("Respons goods receipt memiliki format yang tidak valid.");
    }
    setActiveReceipt(payload);
    setPendingReceiptId(null);
  }, []);

  useEffect(() => {
    let active = true;
    fetchPurchaseOrderPage(0)
      .then((orders) => {
        if (!active) return;
        setPurchaseOrders(orders);
        setOffset(0);
        setHasMore(orders.length === PAGE_SIZE);
        setListError("");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setListError(error instanceof Error ? error.message : "Gagal memuat purchase order.");
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    fetchReferenceData()
      .then((data) => {
        if (!active) return;
        setSuppliers(data.suppliers);
        setProducts(data.products);
        setInventory(data.inventory);
        setReferenceError(data.errors.join(" "));
      })
      .finally(() => {
        if (active) setLoadingReferences(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshSelectedOrder = useCallback(async () => {
    if (selectedOrderId !== null) {
      await loadPurchaseOrderDetail(selectedOrderId);
    }
  }, [loadPurchaseOrderDetail, selectedOrderId]);

  const changePoStatus = async (action: PoAction) => {
    if (!selectedOrder) return;
    const actionText =
      action === "approve"
        ? "menyetujui"
        : action === "place"
          ? "memesan"
          : "membatalkan";
    if (
      !window.confirm(
        `Anda akan ${actionText} purchase order #${selectedOrder.id} untuk ${supplierLabel(selectedOrder)}. Lanjutkan?`,
      )
    ) {
      return;
    }
    setBusyAction(`po-${action}`);
    setDetailError("");
    setSuccessMessage("");
    try {
      const payload = await apiRequest(
        `${API}/purchase-orders/${selectedOrder.id}/${action}`,
        { method: "POST" },
      );
      if (!isResourceStatus(payload)) {
        throw new Error("Respons perubahan status purchase order tidak valid.");
      }
      setSuccessMessage(`Purchase order #${payload.id}: ${STATUS_LABELS[payload.status as PurchaseOrderStatus] || payload.status}.`);
      await Promise.all([
        loadPurchaseOrders(),
        loadPurchaseOrderDetail(selectedOrder.id),
      ]);
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Aksi purchase order gagal.",
      );
    } finally {
      setBusyAction("");
    }
  };

  const createPurchaseOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    setSuccessMessage("");
    const normalizedItems = draftItems.map((item) => ({
      sku: item.sku.trim(),
      ordered_qty: Number(item.ordered_qty),
    }));
    if (!draftSupplierId) {
      setFormError("Pilih supplier terlebih dahulu.");
      return;
    }
    if (
      normalizedItems.some(
        (item) =>
          !item.sku ||
          !Number.isInteger(item.ordered_qty) ||
          item.ordered_qty < 1,
      )
    ) {
      setFormError("Setiap item harus memiliki SKU dan jumlah pesanan minimal 1.");
      return;
    }
    if (new Set(normalizedItems.map((item) => item.sku)).size !== normalizedItems.length) {
      setFormError("SKU yang sama tidak boleh dimasukkan lebih dari sekali.");
      return;
    }
    setBusyAction("create-po");
    try {
      const payload = await apiRequest(`${API}/purchase-orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier_id: Number(draftSupplierId),
          items: normalizedItems,
        }),
      });
      if (!isResourceStatus(payload) || payload.status !== "draft") {
        throw new Error("Respons pembuatan purchase order tidak valid.");
      }
      setSuccessMessage(`Draft purchase order #${payload.id} berhasil dibuat.`);
      setDraftSupplierId("");
      setDraftItems([{ sku: "", ordered_qty: "" }]);
      await Promise.all([
        loadPurchaseOrders(),
        loadPurchaseOrderDetail(payload.id),
      ]);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Gagal membuat draft PO.");
    } finally {
      setBusyAction("");
    }
  };

  const createGoodsReceipt = async () => {
    if (!selectedOrder) return;
    setReceiptError("");
    setSuccessMessage("");
    const receiptItems = selectedOrder.items
      .filter((item) => receiptQtys[item.id])
      .map((item) => ({
        purchase_order_item_id: item.id,
        qty: Number(receiptQtys[item.id]),
      }));
    if (receiptItems.length === 0) {
      setReceiptError("Masukkan jumlah untuk setidaknya satu item.");
      return;
    }
    if (
      receiptItems.some(
        (item) =>
          !Number.isInteger(item.qty) ||
          item.qty < 1 ||
          item.qty >
            remainingQty(
              selectedOrder.items.find(
                (orderItem) => orderItem.id === item.purchase_order_item_id,
              )!,
            ),
      )
    ) {
      setReceiptError("Jumlah penerimaan harus minimal 1 dan tidak boleh melebihi sisa pesanan.");
      return;
    }
    if (!selectedWarehouse) {
      setReceiptError("Pilih gudang yang memiliki target inventory valid.");
      return;
    }
    setBusyAction("create-receipt");
    try {
      const created = await apiRequest(
        `${API}/purchase-orders/${selectedOrder.id}/receipts`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: receiptItems }),
        },
      );
      if (!isResourceStatus(created) || created.status !== "draft") {
        throw new Error("Respons pembuatan goods receipt tidak valid.");
      }
      setPendingReceiptId(created.id);
      setActiveReceipt(null);
      setActiveReceiptWarehouse(selectedWarehouse);
      await loadGoodsReceipt(created.id);
      setSuccessMessage(`Draft goods receipt #${created.id} dibuat; stok belum berubah.`);
      await Promise.all([
        loadPurchaseOrders(),
        loadPurchaseOrderDetail(selectedOrder.id),
      ]);
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Gagal membuat goods receipt.");
    } finally {
      setBusyAction("");
    }
  };

  const postGoodsReceipt = async () => {
    if (!activeReceipt || activeReceipt.status !== "draft") return;
    if (!activeReceiptWarehouse) {
      setReceiptError("Pilih gudang sebelum memposting penerimaan.");
      return;
    }
    const receiptItemRows = activeReceipt.items.map((item) => ({
      id: item.purchase_order_item_id,
      sku: item.sku,
      ordered_qty: item.qty,
      received_qty: 0,
    }));
    if (!receiptWarehouses(receiptItemRows, inventory).includes(activeReceiptWarehouse)) {
      setReceiptError("Gudang tidak lagi memiliki target inventory yang valid untuk semua SKU receipt.");
      return;
    }
    const itemSummary = activeReceipt.items
      .map((item) => `${item.sku}: ${item.qty}`)
      .join(", ");
    if (
      !window.confirm(
        `Posting goods receipt #${activeReceipt.id} ke ${activeReceiptWarehouse} (${itemSummary}) akan menambah stok fisik. Lanjutkan?`,
      )
    ) {
      return;
    }
    setBusyAction("post-receipt");
    setReceiptError("");
    setSuccessMessage("");
    try {
      const payload = await apiRequest(
        `${API}/goods-receipts/${activeReceipt.id}/post`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ warehouse: activeReceiptWarehouse }),
        },
      );
      if (!isResourceStatus(payload) || payload.status !== "posted") {
        throw new Error("Respons posting goods receipt tidak valid.");
      }
      await loadGoodsReceipt(activeReceipt.id);
      await Promise.all([
        loadPurchaseOrders(),
        loadPurchaseOrderDetail(activeReceipt.purchase_order_id),
        loadReferences(),
      ]);
      setSuccessMessage(`Goods receipt #${activeReceipt.id} berhasil diposting.`);
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Gagal memposting goods receipt.");
    } finally {
      setBusyAction("");
    }
  };

  const cancelGoodsReceipt = async () => {
    if (!activeReceipt || activeReceipt.status !== "draft") return;
    if (
      !window.confirm(
        `Batalkan draft goods receipt #${activeReceipt.id}? Tidak ada stok yang akan diubah.`,
      )
    ) {
      return;
    }
    setBusyAction("cancel-receipt");
    setReceiptError("");
    try {
      const payload = await apiRequest(
        `${API}/goods-receipts/${activeReceipt.id}/cancel`,
        { method: "POST" },
      );
      if (!isResourceStatus(payload) || payload.status !== "cancelled") {
        throw new Error("Respons pembatalan goods receipt tidak valid.");
      }
      await loadGoodsReceipt(activeReceipt.id);
      setSuccessMessage(`Goods receipt #${activeReceipt.id} dibatalkan.`);
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Gagal membatalkan goods receipt.");
    } finally {
      setBusyAction("");
    }
  };

  const canCancelActiveReceipt =
    activeReceipt?.status === "draft" && busyAction === "";
  const eligibleReceiptItems =
    selectedOrder?.items.filter((item) => remainingQty(item) > 0) ?? [];
  const selectedReceiptItems = eligibleReceiptItems.filter(
    (item) => Number(receiptQtys[item.id]) > 0,
  );
  const availableWarehouses = receiptWarehouses(selectedReceiptItems, inventory);
  const allowedPoActions: PoAction[] = selectedOrder
    ? selectedOrder.status === "draft"
      ? ["approve", "cancel"]
      : selectedOrder.status === "approved"
        ? ["place", "cancel"]
        : selectedOrder.status === "ordered" ||
            selectedOrder.status === "partially_received"
          ? ["cancel"]
          : []
    : [];
  const canReceive =
    selectedOrder?.status === "ordered" ||
    selectedOrder?.status === "partially_received";
  const hasDraftReceipt =
    activeReceipt?.status === "draft" || pendingReceiptId !== null;
  const activeReceiptWarehouses = activeReceipt
    ? receiptWarehouses(
        activeReceipt.items.map((item) => ({
          id: item.purchase_order_item_id,
          sku: item.sku,
          ordered_qty: item.qty,
          received_qty: 0,
        })),
        inventory,
      )
    : [];
  const canPostActiveReceipt =
    activeReceipt?.status === "draft" &&
    activeReceiptWarehouse !== "" &&
    activeReceiptWarehouses.includes(activeReceiptWarehouse);
  const isBusy = busyAction !== "";

  return (
    <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-label text-label-md uppercase tracking-wide text-light-primary dark:text-dark-primary">
              Procurement
            </p>
            <h1 className="mt-1 font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Purchase Orders
            </h1>
            <p className="mt-1 max-w-2xl font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Kelola draft PO dan catat penerimaan barang melalui workflow backend.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void Promise.all([loadPurchaseOrders(), loadReferences()]);
              if (selectedOrderId !== null) void loadPurchaseOrderDetail(selectedOrderId);
            }}
            disabled={isBusy}
            className="rounded-md border border-light-outline-variant px-4 py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            Muat ulang
          </button>
        </header>

        {successMessage && (
          <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
            {successMessage}
          </div>
        )}
        {receiptError && (
          <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
            {receiptError}
          </div>
        )}

        {referenceError && (
          <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            <p>{referenceError}</p>
            <button type="button" onClick={() => void loadReferences()} className="mt-2 font-semibold underline">
              Muat ulang data pendukung
            </button>
          </div>
        )}

        <section className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-6">
          <div className="mb-4">
            <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Buat draft purchase order
            </h2>
            <p className="mt-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Draft belum memesan barang atau mengubah stok.
            </p>
          </div>
          <form onSubmit={createPurchaseOrder} className="space-y-4">
            <label className="block max-w-xl">
              <span className="mb-1 block text-sm font-medium">Supplier</span>
              <select
                value={draftSupplierId}
                onChange={(event) => setDraftSupplierId(event.target.value)}
                disabled={loadingReferences || suppliers.length === 0 || isBusy}
                className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
              >
                <option value="">Pilih supplier</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-3">
              {draftItems.map((item, index) => (
                <div key={index} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
                  <label>
                    <span className="mb-1 block text-sm font-medium">SKU</span>
                    <select
                      value={item.sku}
                      onChange={(event) =>
                        setDraftItems((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, sku: event.target.value } : row,
                          ),
                        )
                      }
                      disabled={loadingReferences || products.length === 0 || isBusy}
                      className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
                    >
                      <option value="">Pilih produk</option>
                      {products.map((product) => (
                        <option key={product.id} value={product.sku}>
                          {product.sku} — {product.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-sm font-medium">Jumlah dipesan</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={item.ordered_qty}
                      onChange={(event) =>
                        setDraftItems((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, ordered_qty: event.target.value }
                              : row,
                          ),
                        )
                      }
                      disabled={isBusy}
                      className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftItems((current) =>
                        current.length === 1
                          ? current
                          : current.filter((_, rowIndex) => rowIndex !== index),
                      )
                    }
                    disabled={draftItems.length === 1 || isBusy}
                    className="self-end rounded-md px-3 py-2 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40 dark:text-rose-300 dark:hover:bg-rose-950"
                  >
                    Hapus item
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setDraftItems((current) => [...current, { sku: "", ordered_qty: "" }])}
                disabled={isBusy}
                className="rounded-md border border-light-outline-variant px-3 py-2 text-sm dark:border-dark-outline-variant"
              >
                Tambah item
              </button>
              <button
                type="submit"
                disabled={isBusy || loadingReferences || suppliers.length === 0 || products.length === 0}
                className="rounded-md bg-light-primary px-4 py-2 font-label text-label-md text-white disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
              >
                {busyAction === "create-po" ? "Menyimpan..." : "Buat draft PO"}
              </button>
            </div>
          </form>
          {formError && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{formError}</p>}
        </section>

        <section className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)]">
          <div className="min-w-0 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-headline text-title-lg">Purchase order</h2>
              <span className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {purchaseOrders.length} dimuat
              </span>
            </div>
            {listError && <p role="alert" className="mb-3 text-sm text-rose-700 dark:text-rose-300">{listError}</p>}
            {loadingList && purchaseOrders.length === 0 ? (
              <p className="py-8 text-sm text-light-on-surface-variant">Memuat purchase order...</p>
            ) : purchaseOrders.length === 0 ? (
              <p className="py-8 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Belum ada purchase order.
              </p>
            ) : (
              <div className="space-y-3">
                {purchaseOrders.map((order) => (
                  <button
                    type="button"
                    key={order.id}
                    onClick={() => void loadPurchaseOrderDetail(order.id)}
                    disabled={isBusy}
                    className={`w-full rounded-md border p-3 text-left transition-colors ${
                      selectedOrderId === order.id
                        ? "border-light-primary bg-light-surface-container-low dark:border-dark-primary dark:bg-dark-surface-container"
                        : "border-light-outline-variant hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">PO #{order.id} · {supplierLabel(order)}</span>
                      <span className="rounded-full bg-light-surface-container px-2.5 py-1 text-xs dark:bg-dark-surface-container">
                        {STATUS_LABELS[order.status]}
                      </span>
                    </span>
                    <span className="mt-2 flex flex-wrap justify-between gap-2 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span>Dibuat {formatDate(order.created_at)}</span>
                      <span>{order.items.length} item</span>
                    </span>
                    <span className="mt-2 block text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {order.items.map((item) => `${item.sku}: ${item.received_qty}/${item.ordered_qty}`).join(" · ")}
                    </span>
                  </button>
                ))}
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => void loadPurchaseOrders(offset + PAGE_SIZE, true)}
                    disabled={loadingMore || isBusy}
                    className="w-full rounded-md border border-light-outline-variant px-3 py-2 text-sm disabled:opacity-50 dark:border-dark-outline-variant"
                  >
                    {loadingMore ? "Memuat..." : "Muat lebih banyak"}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="min-w-0 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-6">
            {!selectedOrderId ? (
              <p className="py-8 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Pilih purchase order untuk melihat detail dan aksi.
              </p>
            ) : loadingDetail ? (
              <p className="py-8 text-sm text-light-on-surface-variant">Memuat detail...</p>
            ) : detailError && !selectedOrder ? (
              <div role="alert" className="space-y-3 py-6 text-sm text-rose-700 dark:text-rose-300">
                <p>{detailError}</p>
                <button type="button" onClick={() => void refreshSelectedOrder()} className="font-semibold underline">
                  Coba lagi
                </button>
              </div>
            ) : selectedOrder ? (
              <div className="space-y-5">
                <div>
                  <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Purchase order #{selectedOrder.id}</p>
                  <h2 className="mt-1 font-headline text-title-lg">{supplierLabel(selectedOrder)}</h2>
                  <span className="mt-2 inline-flex rounded-full bg-light-surface-container px-2.5 py-1 text-xs dark:bg-dark-surface-container">
                    {STATUS_LABELS[selectedOrder.status]}
                  </span>
                  <dl className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                    <div><dt className="text-light-on-surface-variant">Dibuat</dt><dd>{formatDate(selectedOrder.created_at)}</dd></div>
                    <div><dt className="text-light-on-surface-variant">Diperbarui</dt><dd>{formatDate(selectedOrder.updated_at)}</dd></div>
                    {selectedOrder.approved_at && <div><dt className="text-light-on-surface-variant">Disetujui</dt><dd>{formatDate(selectedOrder.approved_at)}</dd></div>}
                    {selectedOrder.ordered_at && <div><dt className="text-light-on-surface-variant">Dipesan</dt><dd>{formatDate(selectedOrder.ordered_at)}</dd></div>}
                  </dl>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left text-sm">
                    <thead className="border-b border-light-outline-variant text-xs uppercase text-light-on-surface-variant dark:border-dark-outline-variant">
                      <tr><th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Dipesan</th><th className="py-2 pr-3">Diterima</th><th className="py-2">Sisa</th></tr>
                    </thead>
                    <tbody>
                      {selectedOrder.items.map((item) => (
                        <tr key={item.id} className="border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                          <td className="py-3 pr-3 font-medium">{item.sku}</td>
                          <td className="py-3 pr-3">{item.ordered_qty}</td>
                          <td className="py-3 pr-3">{item.received_qty}</td>
                          <td className="py-3">{remainingQty(item)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {allowedPoActions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {allowedPoActions.map((action) => (
                      <button
                        type="button"
                        key={action}
                        onClick={() => void changePoStatus(action)}
                        disabled={isBusy}
                        className={`rounded-md px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                          action === "cancel"
                            ? "border border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-300"
                            : "bg-light-primary text-white dark:bg-dark-primary dark:text-dark-on-primary"
                        }`}
                      >
                        {busyAction === `po-${action}`
                          ? "Memproses..."
                          : action === "approve"
                            ? "Setujui PO"
                            : action === "place"
                              ? "Pesan ke supplier"
                              : "Batalkan PO"}
                      </button>
                    ))}
                  </div>
                )}
                {detailError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{detailError}</p>}
                {canReceive && (
                  <div className="space-y-4 rounded-md border border-light-outline-variant p-4 dark:border-dark-outline-variant">
                    <div>
                      <h3 className="font-semibold">Catat penerimaan barang</h3>
                      <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Pilih jumlah yang benar-benar diterima. Stok baru berubah setelah receipt diposting.
                      </p>
                    </div>
                    {eligibleReceiptItems.length === 0 ? (
                      <p className="text-sm text-light-on-surface-variant">Semua item sudah diterima.</p>
                    ) : (
                      <>
                        <div className="space-y-3">
                          {eligibleReceiptItems.map((item) => (
                            <label key={item.id} className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-3">
                              <span className="text-sm">
                                <span className="block font-medium">{item.sku}</span>
                                <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  Sisa {remainingQty(item)} dari {item.ordered_qty}
                                </span>
                              </span>
                              <input
                                aria-label={`Jumlah diterima untuk ${item.sku}`}
                                type="number"
                                min="0"
                                max={remainingQty(item)}
                                step="1"
                                value={receiptQtys[item.id] ?? ""}
                                onChange={(event) =>
                                  setReceiptQtys((current) => ({
                                    ...current,
                                    [item.id]: event.target.value,
                                  }))
                                }
                                disabled={isBusy || hasDraftReceipt}
                                className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
                              />
                            </label>
                          ))}
                        </div>
                        <label className="block">
                          <span className="mb-1 block text-sm font-medium">Gudang tujuan</span>
                          <select
                            value={selectedWarehouse}
                            onChange={(event) => setSelectedWarehouse(event.target.value)}
                            disabled={isBusy || hasDraftReceipt || availableWarehouses.length === 0}
                            className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
                          >
                            <option value="">Pilih gudang</option>
                            {availableWarehouses.map((warehouse) => (
                              <option key={warehouse} value={warehouse}>{warehouse}</option>
                            ))}
                          </select>
                          {selectedReceiptItems.length > 0 && availableWarehouses.length === 0 && (
                            <span className="mt-1 block text-xs text-rose-700 dark:text-rose-300">
                              Tidak ada gudang dengan tepat satu baris inventory untuk setiap SKU yang dipilih. Penerimaan tidak dapat diposting dengan aman.
                            </span>
                          )}
                        </label>
                        <button
                          type="button"
                          onClick={() => void createGoodsReceipt()}
                          disabled={isBusy || hasDraftReceipt || !selectedWarehouse || selectedReceiptItems.length === 0}
                          className="rounded-md bg-light-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
                        >
                          {busyAction === "create-receipt" ? "Membuat draft..." : "Buat draft penerimaan"}
                        </button>
                        {hasDraftReceipt && (
                          <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Selesaikan atau batalkan draft receipt aktif sebelum membuat receipt lain.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </section>

        {pendingReceiptId !== null && !activeReceipt && (
          <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            <p>
              Draft goods receipt #{pendingReceiptId} sudah dibuat oleh backend, tetapi detailnya belum berhasil dimuat. Receipt baru dinonaktifkan agar tidak membuat duplikat.
            </p>
            <button
              type="button"
              onClick={() => {
                setReceiptError("");
                void loadGoodsReceipt(pendingReceiptId).catch((error: unknown) =>
                  setReceiptError(error instanceof Error ? error.message : "Gagal memuat detail goods receipt."),
                );
              }}
              disabled={isBusy}
              className="mt-2 font-semibold underline disabled:opacity-50"
            >
              Muat ulang detail receipt
            </button>
          </section>
        )}

        {activeReceipt && (
          <section className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Goods receipt #{activeReceipt.id} · PO #{activeReceipt.purchase_order_id}
                </p>
                <h2 className="mt-1 font-headline text-title-lg">Penerimaan barang</h2>
                <p className="mt-1 text-sm">
                  Status: <span className="font-semibold">{RECEIPT_STATUS_LABELS[activeReceipt.status]}</span>
                  {" · "}Waktu diterima: {formatDate(activeReceipt.received_at)}
                </p>
              </div>
              {activeReceipt.status === "draft" && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void postGoodsReceipt()}
                    disabled={isBusy || !canPostActiveReceipt}
                    className="rounded-md bg-light-primary px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
                  >
                    {busyAction === "post-receipt" ? "Memposting..." : "Posting penerimaan"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelGoodsReceipt()}
                    disabled={!canCancelActiveReceipt}
                    className="rounded-md border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300"
                  >
                    {busyAction === "cancel-receipt" ? "Membatalkan..." : "Batalkan draft"}
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(15rem,0.5fr)]">
              <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {activeReceipt.items.map((item) => (
                  <li key={item.id} className="flex justify-between gap-3 py-2 text-sm">
                    <span>{item.sku}</span><span>{item.qty} unit</span>
                  </li>
                ))}
              </ul>
              {activeReceipt.status === "draft" ? (
                <label>
                  <span className="mb-1 block text-sm font-medium">Gudang untuk posting</span>
                  <select
                    value={activeReceiptWarehouse}
                    onChange={(event) => setActiveReceiptWarehouse(event.target.value)}
                    disabled={isBusy}
                    className="w-full rounded-md border border-light-outline-variant bg-transparent px-3 py-2 dark:border-dark-outline-variant"
                  >
                    <option value="">Pilih gudang</option>
                    {activeReceiptWarehouses.map((warehouse) => (
                      <option key={warehouse} value={warehouse}>{warehouse}</option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Pilihan dibatasi pada gudang yang memiliki tepat satu target inventory untuk setiap SKU.
                  </span>
                  {activeReceiptWarehouses.length === 0 && (
                    <span className="mt-1 block text-xs text-rose-700 dark:text-rose-300">
                      Tidak ada gudang tujuan yang aman untuk posting receipt ini.
                    </span>
                  )}
                </label>
              ) : (
                <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {activeReceipt.status === "posted"
                    ? "Penerimaan telah diposting oleh backend."
                    : "Draft penerimaan dibatalkan; stok tidak berubah."}
                </p>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
