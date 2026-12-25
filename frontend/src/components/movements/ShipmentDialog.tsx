import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { baseQuantity, formatQuantity, pieceUnits } from "@/components/products/stock-quantity";
import { useI18n } from "@/hooks/use-i18n";
import { useSettingsContext } from "@/hooks/use-settings";
import { dateTime } from "@/lib/format";
import { isApiError } from "@/services/api";
import { shipmentService, type Shipment, type ShipmentDetail } from "@/services/movements.service";
import type { Product, User, Warehouse } from "@/types";

type Props = {
  initialId: string;
  user: User;
  warehouses: Warehouse[];
  products: Product[];
  onClose: () => void;
};

function ShipmentQuantities({ shipment, unit }: { shipment: Shipment; unit: string }) {
  const { t, language } = useI18n();
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-md border p-3 sm:grid-cols-4">
      {(["dispatchedQty", "receivedQty", "lostQty", "inTransitQty"] as const).map((key) => (
        <div key={key}>
          <dt className="text-xs text-muted-foreground">{t(`shipments.${key}`)}</dt>
          <dd className="font-medium tabular-nums">
            {formatQuantity(shipment[key], language)} {unit}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ShipmentDialog({ initialId, user, warehouses, products, onClose }: Props) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const qc = useQueryClient();
  const [id, setId] = useState(initialId);
  const [action, setAction] = useState<"receipts" | "losses">("receipts");
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = [user.ecosystemId, user.id, user.role];
  const history = useQuery({
    queryKey: ["shipments", ...scope],
    queryFn: shipmentService.list,
  });
  const detailKey = ["shipment", ...scope, id];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: () => shipmentService.get(id),
    enabled: !!id,
  });
  const shipment = detail.data?.shipment;
  const product = products.find((p) => p.id === shipment?.productId);
  const units = product?.units ?? pieceUnits;
  const unit = product ? t(`stock.units.${units.baseUnit}`) : "";
  const fmt = (n: number) => formatQuantity(n, language) + (unit ? " " + unit : "");
  const canReceive =
    !!shipment &&
    !!product &&
    user.role !== "inspector" &&
    user.role !== "cashier" &&
    warehouses.some((w) => w.id === shipment.toWarehouseId);
  const reasonRequired = action === "losses" || !!shipment?.receivedQty || !!shipment?.lostQty;
  const qty = baseQuantity(raw, units, "BASE", language);
  const inTransit = history.data
    ?.filter((row) => row.productId === product?.id)
    .reduce((sum, row) => sum + Math.round(row.inTransitQty * 1000), 0);
  const onHand =
    product?.stockByWarehouse &&
    Object.values(product.stockByWarehouse).reduce(
      (sum, value) => sum + Math.round(value * 1000),
      0,
    );
  function select(shipmentId: string) {
    setId(shipmentId);
    setAction("receipts");
    setRaw("");
    setReason("");
    setError("");
  }
  async function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      busy ||
      !canReceive ||
      qty === null ||
      qty > shipment!.inTransitQty ||
      (reasonRequired && !reason.trim())
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result: ShipmentDetail = await shipmentService.resolve(
        id,
        action,
        qty,
        reason.trim() || null,
        user,
      );
      qc.setQueryData(detailKey, result);
      setRaw("");
      setReason("");
      await Promise.all(
        ["shipments", "shipment", "products", "movements", "audit"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (err) {
      if (isApiError(err) && err.code === "SHIPMENT_QUANTITY_EXCEEDED") {
        setError("shipments.exceeded");
        await detail.refetch();
      } else if (isApiError(err) && err.code === "SHIPMENT_REASON_REQUIRED") {
        setError("shipments.reasonRequired");
        await detail.refetch();
      } else {
        setError("shipments.resolveFailed");
      }
    } finally {
      setBusy(false);
    }
  }
  const query = id ? detail : history;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("shipments.title")}</DialogTitle>
          <DialogDescription>{t("shipments.effect")}</DialogDescription>
        </DialogHeader>
        {id && (
          <Button
            variant="outline"
            className="justify-self-start"
            disabled={busy}
            onClick={() => select("")}
          >
            {t("shipments.all")}
          </Button>
        )}
        {query.isPending ? (
          <p role="status">{t("shipments.loading")}</p>
        ) : query.isError ? (
          <p role="alert">
            {t("shipments.readFailed")}{" "}
            <Button variant="link" onClick={() => query.refetch()}>
              {t("shipments.retry")}
            </Button>
          </p>
        ) : !id ? (
          <ul className="space-y-3">
            {history.data?.length === 0 && <li>{t("shipments.empty")}</li>}
            {history.data?.map((row) => (
              <li key={row.id} className="rounded-md border p-3">
                <Button
                  variant="link"
                  className="h-auto whitespace-normal p-0 text-left"
                  onClick={() => select(row.id)}
                >
                  {row.productName} · {row.fromWarehouseName} → {row.toWarehouseName}
                </Button>
                <p className="text-sm text-muted-foreground">
                  {dateTime(row.dispatchedAt, language, businessTimeZone)} ·{" "}
                  {t("shipments.inTransitQty")} {formatQuantity(row.inTransitQty, language)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          shipment && (
            <>
              <h3 className="font-medium">
                {shipment.productName} · {shipment.fromWarehouseName} → {shipment.toWarehouseName}
              </h3>
              <ShipmentQuantities shipment={shipment} unit={unit} />
              {product &&
                product.stockByWarehouse &&
                warehouses.some((w) => w.id === shipment.toWarehouseId) && (
                  <p>
                    {t("shipments.destinationStock", {
                      site: shipment.toWarehouseName,
                      qty: fmt(product.stockByWarehouse[shipment.toWarehouseId] ?? 0),
                    })}
                  </p>
                )}
              {user.role === "admin" &&
                onHand !== undefined &&
                history.isSuccess &&
                inTransit !== undefined && (
                  <p className="text-sm">
                    {t("shipments.companyStock", {
                      onHand: fmt(onHand / 1000),
                      transit: fmt(inTransit / 1000),
                      total: fmt((onHand + inTransit) / 1000),
                    })}
                  </p>
                )}
              {canReceive && shipment.inTransitQty > 0 && (
                <form className="space-y-3" onSubmit={resolve}>
                  <fieldset disabled={busy} className="space-y-3">
                    <Label htmlFor="shipment-action">{t("shipments.action")}</Label>
                    <select
                      id="shipment-action"
                      className="h-9 w-full rounded-md border border-input bg-background px-2"
                      value={action}
                      onChange={(e) => {
                        setAction(e.target.value === "losses" ? "losses" : "receipts");
                        setError("");
                      }}
                    >
                      <option value="receipts">{t("shipments.receive")}</option>
                      <option value="losses">{t("shipments.loss")}</option>
                    </select>
                    <Label htmlFor="shipment-quantity">
                      {t("stock.quantity")} ({unit})
                    </Label>
                    <Input
                      id="shipment-quantity"
                      inputMode="decimal"
                      required
                      value={raw}
                      onChange={(e) => setRaw(e.target.value)}
                    />
                    {raw && (qty === null || qty > shipment.inTransitQty) && (
                      <p role="alert">
                        {t(qty === null ? "stock.units.invalid" : "shipments.exceeded")}
                      </p>
                    )}
                    <Label htmlFor="shipment-reason">
                      {t(
                        reasonRequired
                          ? "shipments.reasonRequired"
                          : "stock.movements.optionalNote",
                      )}
                    </Label>
                    <Textarea
                      id="shipment-reason"
                      value={reason}
                      required={reasonRequired}
                      maxLength={240}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <Button
                      disabled={
                        qty === null ||
                        qty > shipment.inTransitQty ||
                        (reasonRequired && !reason.trim())
                      }
                      type="submit"
                    >
                      {t(action === "receipts" ? "shipments.receive" : "shipments.loss")}
                    </Button>
                  </fieldset>
                </form>
              )}
              {error && <p role="alert">{t(error)}</p>}
              <h3 className="font-medium">{t("shipments.events")}</h3>
              <ol className="space-y-3">
                {detail.data?.events.map((event) => (
                  <li key={event.id} className="border-t pt-2">
                    <strong>
                      {t(`shipments.event.${event.type}`)} · {fmt(event.qty)}
                    </strong>
                    <p className="break-words text-sm">
                      {t("stock.user")} {event.actorId === user.id ? user.name : event.actorId} ·{" "}
                      <time dateTime={event.createdAt}>
                        {dateTime(event.createdAt, language, businessTimeZone)}
                      </time>
                    </p>
                    {event.reason && <p className="break-words text-sm">{event.reason}</p>}
                  </li>
                ))}
              </ol>
            </>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
