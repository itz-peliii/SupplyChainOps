"use client";

import { useAgent } from "../components/AgentContext";

const EXAMPLES = [
  [
    "Audit stok Surabaya & PO urgen",
    "Analisis stok di bawah minimum di gudang Surabaya, hitung restock dari rata-rata penjualan 30 hari, lalu buat draf Purchase Order.",
  ],
  [
    "Cek gudang Jakarta",
    "Cek barang yang menipis di gudang Jakarta dan hitung jumlah restock-nya.",
  ],
  ["Semua stok menipis", "Tampilkan semua barang yang stoknya di bawah minimum."],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pretty(value: unknown): string {
  if (value === undefined) return "Tidak ada data.";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function statusStyle(status: string): string {
  if (status === "completed") {
    return "bg-success-container text-on-success-container";
  }
  if (status === "awaiting_approval") {
    return "bg-warning-container text-on-warning-container";
  }
  if (status === "failed" || status === "error") {
    return "bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error";
  }
  return "bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface";
}

function statusLabel(status: string): string {
  return status.replaceAll("_", " ");
}

export default function AgentWorkspace() {
  const {
    command,
    setCommand,
    loading,
    error,
    result,
    status,
    runAgent,
    resolveApproval,
  } = useAgent();
  const approval = result?.approval ?? null;
  const actionResult = isRecord(result?.result) ? result.result : null;
  const createdOrderId =
    result?.status === "completed" &&
    approval?.action === "create_customer_order" &&
    actionResult?.status === "draft" &&
    typeof actionResult.order_id === "number"
      ? actionResult.order_id
      : null;
  const createdPurchaseOrderId =
    result?.status === "completed" &&
    approval?.action === "create_purchase_order" &&
    actionResult?.status === "draft" &&
    typeof actionResult.purchase_order_id === "number"
      ? actionResult.purchase_order_id
      : null;
  const waitingForApproval = status === "awaiting_approval";

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
      <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
              SupplyChainOps Agent
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Perintahkan agent untuk membaca stok, menghitung restock, dan
              mengajukan aksi yang memerlukan persetujuan.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-label text-label-md capitalize ${statusStyle(status)}`}
            aria-live="polite"
          >
            {statusLabel(status)}
          </span>
        </div>

        <textarea
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          disabled={loading || waitingForApproval}
          rows={3}
          className="w-full p-4 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-lg focus:outline-none focus:ring-2 focus:ring-brand-indigo resize-none disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Contoh:
            </span>
            {EXAMPLES.map(([label, text]) => (
              <button
                key={label}
                onClick={() => setCommand(text)}
                disabled={loading || waitingForApproval}
                className="px-3 py-1.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md hover:border-brand-indigo transition-colors disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={runAgent}
            disabled={loading || waitingForApproval}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-gradient-to-r from-brand-indigo to-brand-violet text-light-on-primary glow-active hover:opacity-95 disabled:opacity-50 transition-opacity"
          >
            <span
              className={`material-symbols-outlined text-[18px] ${loading ? "animate-spin" : ""}`}
              aria-hidden
            >
              {loading ? "progress_activity" : "play_arrow"}
            </span>
            <span className="font-label text-label-lg">
              {loading
                ? "Menjalankan…"
                : waitingForApproval
                  ? "Selesaikan approval dulu"
                  : "Run Agent"}
            </span>
          </button>
        </div>
        {error && (
          <p
            className="font-body text-body-sm text-light-error dark:text-dark-error"
            role="alert"
          >
            ⚠️ {error}
          </p>
        )}
      </section>

      {result && (
        <>
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col gap-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Hasil run
                </h2>
                <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-all">
                  run_id: {result.run_id}
                </p>
              </div>
              <span
                className={`px-3 py-1.5 rounded-full font-label text-label-md capitalize ${statusStyle(result.status)}`}
              >
                {statusLabel(result.status)}
              </span>
            </header>
            <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
              {result.answer || result.error || "Run belum memiliki ringkasan."}
            </p>
            {result.error && (
              <p className="font-body text-body-sm text-light-error dark:text-dark-error">
                {result.error_type ? `${result.error_type}: ` : ""}
                {result.error}
              </p>
            )}
          </section>

          {approval && (
            <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-warning rounded-lg p-6 shadow-sm flex flex-col gap-4">
              <header>
                <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  {approval.action === "update_stock"
                    ? "Persetujuan perubahan stok"
                    : approval.action === "create_customer_order"
                      ? "Persetujuan draft order pelanggan"
                      : "Persetujuan draft purchase order"}
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {result.status === "awaiting_approval"
                    ? "Periksa aksi dan argumen yang tersimpan. Browser hanya mengirim keputusan, bukan argumen aksi."
                    : `Status aksi: ${statusLabel(result.status)}`}
                </p>
              </header>

              {approval.action === "update_stock" && (
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Detail label="SKU" value={approval.sku} />
                  <Detail label="Gudang" value={approval.warehouse} />
                  <Detail label="Stok fisik saat diminta" value={approval.old_stock} />
                  <Detail label="Stok baru" value={approval.new_stock} />
                  <Detail label="Reservasi aktif" value={approval.active_reserved_stock} />
                  <Detail label="Stok tersedia" value={approval.available_stock} />
                </dl>
              )}

              {approval.action === "create_customer_order" && (
                <>
                  <dl className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    <Detail label="Pelanggan" value={approval.customer_name} />
                    <Detail label="Jumlah item" value={approval.items.length} />
                    <Detail label="Total kuantitas" value={approval.total_qty} />
                  </dl>
                  <ItemList
                    items={approval.items.map((item) => ({
                      sku: item.sku,
                      location: item.warehouse,
                      quantity: item.qty,
                    }))}
                  />
                </>
              )}

              {approval.action === "create_purchase_order" && (
                <>
                  <dl className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    <Detail label="Supplier ID" value={approval.supplier_id} />
                    <Detail label="Jumlah item" value={approval.items.length} />
                    <Detail
                      label="Total dipesan"
                      value={approval.total_ordered_qty}
                    />
                  </dl>
                  <ItemList
                    items={approval.items.map((item) => ({
                      sku: item.sku,
                      location: null,
                      quantity: item.ordered_qty,
                    }))}
                  />
                </>
              )}

              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Berlaku sampai:{" "}
                <time dateTime={approval.expires_at}>
                  {new Date(approval.expires_at).toLocaleString()}
                </time>
              </p>
              {result.status === "awaiting_approval" && (
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => resolveApproval("approve")}
                    disabled={loading}
                    className="px-4 py-2 rounded-md bg-success-container text-on-success-container font-label disabled:opacity-50"
                  >
                    {loading ? "Memproses…" : "Setujui aksi"}
                  </button>
                  <button
                    onClick={() => resolveApproval("reject")}
                    disabled={loading}
                    className="px-4 py-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface font-label disabled:opacity-50"
                  >
                    Tolak
                  </button>
                </div>
              )}
            </article>
          )}

          {createdOrderId !== null &&
            approval?.action === "create_customer_order" && (
              <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-success rounded-lg p-5 shadow-sm flex flex-col gap-3">
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Draft order berhasil dibuat
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Order #{createdOrderId} · {String(actionResult?.status)}
                </p>
                <ItemList
                  items={approval.items.map((item) => ({
                    sku: item.sku,
                    location: item.warehouse,
                    quantity: item.qty,
                  }))}
                />
              </article>
            )}

          {createdPurchaseOrderId !== null &&
            approval?.action === "create_purchase_order" && (
              <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-success rounded-lg p-5 shadow-sm flex flex-col gap-3">
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Draft purchase order berhasil dibuat
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  PO #{createdPurchaseOrderId} · Supplier ID{" "}
                  {approval.supplier_id} · {String(actionResult?.status)}
                </p>
                <ItemList
                  items={approval.items.map((item) => ({
                    sku: item.sku,
                    location: null,
                    quantity: item.ordered_qty,
                  }))}
                />
              </article>
            )}

          {(result.purchase_orders ?? []).length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              {(result.purchase_orders ?? []).map((po) => (
                <article
                  key={po.po_number}
                  className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-5 shadow-sm flex flex-col justify-between gap-4"
                >
                  <div className="flex flex-col gap-3">
                    <header className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-mono-md text-brand-indigo dark:text-dark-primary font-semibold">
                          {po.po_number}
                        </p>
                        <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mt-0.5">
                          {po.supplier}
                        </h3>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md">
                        {po.status}
                      </span>
                    </header>
                    <div className="border-t border-light-outline-variant dark:border-dark-outline-variant pt-3 flex flex-col gap-2">
                      {po.items.map((item, index) => (
                        <div
                          key={`${item.sku}-${index}`}
                          className="flex items-center justify-between text-body-sm"
                        >
                          <span className="text-light-on-surface dark:text-dark-on-surface">
                            <span className="font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {item.sku}
                            </span>{" "}
                            · {item.name}
                          </span>
                          <span className="font-mono tabular-nums text-light-on-surface dark:text-dark-on-surface">
                            ×{item.qty}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <footer className="pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Total
                    </span>
                    <span className="font-headline text-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      {po.total_qty} unit
                    </span>
                  </footer>
                </article>
              ))}
            </div>
          )}

          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-6 shadow-sm flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Trace run
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {result.trace.length} langkah dari response backend
                </p>
              </div>
            </header>
            {result.trace.length === 0 ? (
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Belum ada langkah trace untuk run ini.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {result.trace.map((step, index) => (
                  <li
                    key={`${step.run_id}-${step.step}-${index}`}
                    className="rounded-md border border-light-outline-variant dark:border-dark-outline-variant p-4 flex flex-col gap-3"
                  >
                    <header className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                        Langkah {step.step}: <code>{step.action}</code>
                      </h3>
                      <span
                        className={`px-2.5 py-1 rounded-full font-label text-label-sm capitalize ${statusStyle(step.status)}`}
                      >
                        {statusLabel(step.status)}
                      </span>
                    </header>
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                      <TraceValue label="Input" value={step.input} />
                      <TraceValue
                        label="Observation"
                        value={step.observation}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md bg-light-surface-container-low dark:bg-dark-surface-container p-3">
      <dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {label}
      </dt>
      <dd className="font-mono text-light-on-surface dark:text-dark-on-surface break-words">
        {value}
      </dd>
    </div>
  );
}

function ItemList({
  items,
}: {
  items: { sku: string; location: string | null; quantity: number }[];
}) {
  return (
    <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant border-y border-light-outline-variant dark:border-dark-outline-variant">
      {items.map((item, index) => (
        <li
          key={`${item.sku}-${index}`}
          className="py-2 flex flex-wrap items-center justify-between gap-2 font-body text-body-sm"
        >
          <span className="text-light-on-surface dark:text-dark-on-surface">
            <span className="font-mono">{item.sku}</span>
            {item.location ? ` · ${item.location}` : ""}
          </span>
          <span className="font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Qty {item.quantity}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TraceValue({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <h4 className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant mb-1">
        {label}
      </h4>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-light-surface-container-low dark:bg-dark-surface-container p-3 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
        {pretty(value)}
      </pre>
    </div>
  );
}
