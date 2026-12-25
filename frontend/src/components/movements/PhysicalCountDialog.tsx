import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { baseQuantity, formatQuantity } from "@/components/products/stock-quantity";
import { useI18n } from "@/hooks/use-i18n";
import { useSettingsContext } from "@/hooks/use-settings";
import { useCurrentUser } from "@/hooks/use-current-user";
import { dateTime } from "@/lib/format";
import { isApiError } from "@/services/api";
import { countService, type CountDetail } from "@/services/movements.service";
import type { Product, Warehouse } from "@/types";

function Pages({
  page,
  size,
  total,
  setPage,
}: {
  page: number;
  size: number;
  total: number;
  setPage: (page: number) => void;
}) {
  const { t } = useI18n();
  if (total <= size) return null;
  return (
    <div className="flex gap-2">
      <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
        {t("opening.previous")}
      </Button>
      <Button
        variant="outline"
        disabled={(page + 1) * size >= total}
        onClick={() => setPage(page + 1)}
      >
        {t("opening.next")}
      </Button>
    </div>
  );
}

export function PhysicalCountDialog({
  onClose,
  products,
  warehouses,
  location,
  readOnly,
}: {
  onClose: () => void;
  products: Product[];
  warehouses: Warehouse[];
  location: string;
  readOnly: boolean;
}) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const { user } = useCurrentUser();
  const qc = useQueryClient();
  const [page, setPage] = useState(0);
  const [activityPage, setActivityPage] = useState(0);
  const [productId, setProduct] = useState("");
  const [warehouseId, setWarehouse] = useState(location);
  const [detail, setDetail] = useState<CountDetail | null>(null);
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = detail?.count;
  const history = useQuery({
    queryKey: ["physicalCounts", user?.ecosystemId, user?.id, user?.role, page],
    queryFn: () => countService.list(page),
    enabled: !detail,
  });
  const activity = useQuery({
    queryKey: [
      "countActivity",
      user?.ecosystemId,
      user?.id,
      user?.role,
      count?.id,
      detail?.review.cutoff,
      activityPage,
    ],
    queryFn: () => countService.activity(count!.id, activityPage),
    enabled: !!detail && detail.review.cutoff > detail.count.baselineCutoff,
  });
  const quantity = (value: number) =>
    formatQuantity(value, language) + " " + t(`stock.units.${count!.baseUnit}`);
  const when = (iso: string) => dateTime(iso, language, businessTimeZone);
  const observed = count ? baseQuantity(raw, count, "BASE", language, true) : null;
  const changed = !!detail && detail.review.cutoff !== detail.count.baselineCutoff;
  const finished = !!count?.finishedAt;
  function display(value: CountDetail) {
    setDetail(value);
    setActivityPage(0);
    setRaw("");
    setReviewed(false);
    setStale(false);
  }
  async function read(get: () => Promise<CountDetail>) {
    setBusy(true);
    setError(false);
    try {
      display(await get());
      setReason("");
      await qc.invalidateQueries({ queryKey: ["physicalCounts"] });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function finish() {
    if (!detail || observed === null || !reason.trim() || stale || (changed && !reviewed)) return;
    setBusy(true);
    setError(false);
    try {
      display(
        await countService.finish(detail.count.id, detail.review.cutoff, observed, reason.trim()),
      );
      await Promise.all(
        ["physicalCounts", "movements", "products", "audit"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (err) {
      if (
        isApiError(err) &&
        (err.code === "STALE_STOCK_COUNT" || err.code === "COUNT_ALREADY_FINALIZED")
      ) {
        setStale(true);
        setRaw("");
        setReviewed(false);
      } else setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t("counts.title")}</DialogTitle>
        </DialogHeader>
        {error && <p role="alert">{t("counts.failed")}</p>}
        {!detail && (
          <>
            {!readOnly && (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (productId && warehouseId)
                    void read(() => countService.start(productId, warehouseId));
                }}
              >
                <label className="grid gap-1">
                  {t("stock.product")}
                  <select
                    className="rounded-md border bg-background p-2"
                    required
                    value={productId}
                    onChange={(e) => setProduct(e.target.value)}
                  >
                    <option value="">{t("stock.movements.productPlaceholder")}</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.sku}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  {t("opening.warehouseId")}
                  <select
                    className="rounded-md border bg-background p-2"
                    required
                    value={warehouseId}
                    onChange={(e) => setWarehouse(e.target.value)}
                  >
                    <option value="">{t("stock.movements.warehousePlaceholder")}</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Button disabled={busy || !productId || !warehouseId}>{t("counts.start")}</Button>
              </form>
            )}
            <h3 className="font-semibold">{t("counts.history")}</h3>
            {history.isError && (
              <Button variant="outline" onClick={() => history.refetch()}>
                {t("counts.retry")}
              </Button>
            )}
            {!history.isFetching && history.data?.total === 0 && <p>{t("counts.empty")}</p>}
            {history.data?.content.map((c) => (
              <Button
                key={c.id}
                variant="outline"
                className="h-auto justify-start whitespace-normal text-left"
                disabled={busy}
                onClick={() => read(() => countService.get(c.id))}
              >
                {c.productName} · {c.warehouseName} ·{" "}
                {t(c.finishedAt ? "counts.finished" : "counts.open")} ·{" "}
                {when(c.finishedAt ?? c.startedAt)}
              </Button>
            ))}
            {history.data && <Pages page={page} setPage={setPage} {...history.data} />}
          </>
        )}
        {detail && count && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDetail(null);
                setError(false);
                setPage(0);
              }}
            >
              {t("counts.history")}
            </Button>
            <h3 className="font-semibold">
              {count.productName} · {count.sku} · {count.warehouseName}
            </h3>
            <p>
              {t("counts.started", {
                name: count.startedByName ?? count.startedBy,
                when: when(count.startedAt),
              })}
            </p>
            <p>{t("counts.baseline", { qty: quantity(count.baselineQuantity) })}</p>
            <p>
              {t("counts.expected", {
                qty: quantity(count.expectedQuantity ?? detail.review.quantity),
              })}
            </p>
            {changed && (
              <section className="space-y-2">
                <h4>{t("counts.activity")}</h4>
                {activity.isError && (
                  <Button variant="outline" onClick={() => activity.refetch()}>
                    {t("counts.retry")}
                  </Button>
                )}
                {activity.data?.content.map((row) => (
                  <p key={row.movementId}>
                    {t(`stock.movement.${row.type}`)} · {quantity(row.change)} ·{" "}
                    {row.userName ?? row.userId} · {when(row.createdAt)}
                  </p>
                ))}
                {activity.data && (
                  <Pages page={activityPage} setPage={setActivityPage} {...activity.data} />
                )}
              </section>
            )}
            {finished && (
              <section className="space-y-2 border-t pt-3">
                <h4 className="font-semibold">{t("counts.finished")}</h4>
                <p>
                  {t("counts.observed")} · {quantity(count.countedQuantity!)}
                </p>
                <p>
                  {t("counts.variance", {
                    qty: quantity(count.countedQuantity! - count.expectedQuantity!),
                  })}
                </p>
                <p>
                  {t("counts.reason")} · {count.reason}
                </p>
                <p>
                  {t("counts.recorded", {
                    name: count.finishedByName ?? count.finishedBy!,
                    when: when(count.finishedAt!),
                  })}
                </p>
                {count.adjustmentId && (
                  <p className="break-all">{t("counts.adjustment", { id: count.adjustmentId })}</p>
                )}
              </section>
            )}
            {!finished && !readOnly && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void finish();
                }}
              >
                {stale && (
                  <div role="alert">
                    <p>{t("counts.stale")}</p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => read(() => countService.get(count.id))}
                    >
                      {t("counts.refresh")}
                    </Button>
                  </div>
                )}
                {changed && !stale && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={reviewed}
                      disabled={!activity.data || activity.isError}
                      onChange={(e) => setReviewed(e.target.checked)}
                    />
                    {t("counts.reviewed")}
                  </label>
                )}
                <label className="grid gap-1">
                  {t("counts.observed")} ({t(`stock.units.${count.baseUnit}`)})
                  <Input
                    inputMode="decimal"
                    value={raw}
                    disabled={stale}
                    onChange={(e) => setRaw(e.target.value)}
                  />
                </label>
                {raw !== "" && observed === null && (
                  <p role="alert">{t("counts.invalid", { precision: count.quantityPrecision })}</p>
                )}
                {observed !== null && (
                  <p>
                    {t("counts.variance", { qty: quantity(observed - detail.review.quantity) })}
                  </p>
                )}
                <label className="grid gap-1">
                  {t("counts.reason")}
                  <Input
                    maxLength={240}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <Button
                  disabled={
                    busy || stale || (changed && !reviewed) || observed === null || !reason.trim()
                  }
                >
                  {t("counts.finish")}
                </Button>
              </form>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
