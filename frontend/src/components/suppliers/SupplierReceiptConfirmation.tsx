import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/PageHeader";
import { baseQuantity, formatQuantity } from "@/components/products/stock-quantity";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useWarehouses } from "@/hooks/queries";
import { useI18n } from "@/hooks/use-i18n";
import { useCurrencies } from "@/hooks/use-settings";
import { isApiError } from "@/services/api";
import type { PurchaseOrder } from "@/services/purchase-orders.service";
import { supplierReceiptsService, type SourceKind } from "@/services/supplier-receipts.service";
import type { User, Warehouse } from "@/types";
import type { DocumentHeader, Line } from "./receiving-document";
import { SupplierReceiptDetail } from "./SupplierReceiptDetail";

type Props = {
  user: User;
  supplier: { id: string; name: string };
  source: File;
  kind: SourceKind;
  header: DocumentHeader;
  previewLines: Line[];
  order?: PurchaseOrder;
  fixedSite?: Warehouse;
  onBack: () => void;
  onClose: () => void;
};

function errorKey(error: unknown) {
  if (isApiError(error)) {
    switch (error.code) {
      case "SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT":
        return "receipts.duplicate";
      case "SUPPLIER_RECEIPT_ORDER_BALANCE":
        return "receipts.balanceChanged";
      case "SUPPLIER_RECEIPT_REFERENCE":
        return "receipts.referenceChanged";
      case "SUPPLIER_RECEIPT_DUPLICATE_LINE":
        return "receipts.duplicateLine";
      case "SUPPLIER_RECEIPT_SOURCE":
        return "receipts.sourceError";
      case "RECEIVING_DOCUMENT_LIMIT":
        return "receiving.limit";
      case "INVALID_QUANTITY":
        return "receipts.quantityError";
      case "SUPPLIER_RECEIPT_COST":
        return "receipts.costError";
      case "OPERATION_KEY_CONFLICT":
        return "common.conflictHelp";
    }
    if (error.status === 403 || error.status === 404) return "receipts.accessError";
  }
  return "receipts.postError";
}

export function SupplierReceiptConfirmation({
  user,
  supplier,
  source,
  kind,
  header,
  previewLines,
  order,
  fixedSite,
  onBack,
  onClose,
}: Props) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const warehouses = useWarehouses(!fixedSite);
  const currencies = useCurrencies();
  const [siteId, setSiteId] = useState("");
  const [actual, setActual] = useState<Record<number, string>>({});
  const [costs, setCosts] = useState<Record<number, { amount: string; currency: string }>>({});
  const [traceability, setTraceability] = useState<
    Record<number, { lotCode: string; expiryDate: string }>
  >({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const sites = warehouses.data ?? [];
  const site =
    fixedSite ??
    sites.find(({ id }) => id === siteId) ??
    (sites.length === 1 ? sites[0] : undefined);
  const codes = previewLines.map(({ part }) => part);
  const products = useQuery({
    queryKey: ["supplier-receipt-matches", user.ecosystemId, user.id, site?.id, supplier.id, codes],
    queryFn: () => supplierReceiptsService.matches(site!.id, supplier.id, codes),
    enabled: !order && !!site,
    retry: false,
  });
  const reviewed = previewLines.map((line) => {
    const orderLine = order?.lines.find(({ partNumber }) => partNumber === line.part);
    const product = orderLine ?? products.data?.find(({ partNumber }) => partNumber === line.part);
    const actualText = actual[line.id] ?? "";
    const quantity =
      product && actualText.trim()
        ? baseQuantity(actualText, product, "BASE", actualText.includes(",") ? "es" : "en")
        : null;
    const invalid =
      !!actualText.trim() &&
      (quantity === null || (orderLine && quantity > orderLine.remainingQty));
    const cost = costs[line.id] ?? { amount: "", currency: "" };
    const amount = cost.amount.trim().replace(",", ".");
    const hasCost = !!amount || !!cost.currency;
    const invalidCost =
      hasCost &&
      (quantity === null ||
        !/^\d{1,12}(\.\d{1,6})?$/.test(amount) ||
        !currencies.data?.some(({ code }) => code === cost.currency));
    const trace = traceability[line.id] ?? { lotCode: "", expiryDate: "" };
    const invalidTrace = !!(trace.lotCode.trim() || trace.expiryDate) && quantity === null;
    return {
      line,
      orderLine,
      product,
      actualText,
      quantity,
      invalid,
      cost,
      amount,
      invalidCost,
      trace,
      invalidTrace,
    };
  });
  const lines = reviewed.flatMap(({ product, orderLine, quantity, amount, cost, trace }) =>
    product && quantity !== null
      ? [
          {
            productId: product.productId,
            partNumber: product.partNumber,
            orderLineId: orderLine?.id,
            quantity,
            unitCost: amount || undefined,
            costCurrency: cost.currency || undefined,
            lotCode: trace.lotCode.trim() || undefined,
            expiryDate: trace.expiryDate || undefined,
          },
        ]
      : [],
  );
  const duplicateProducts = new Set(lines.map(({ productId }) => productId)).size !== lines.length;
  const ready =
    !!site &&
    lines.length > 0 &&
    !duplicateProducts &&
    reviewed.every(
      ({ product, invalid, invalidCost, invalidTrace }) =>
        product && !invalid && !invalidCost && !invalidTrace,
    );
  const confirm = useMutation({
    mutationFn: () =>
      supplierReceiptsService.confirm(
        site!.id,
        {
          supplierId: supplier.id,
          orderId: order?.order.id,
          documentKind: kind.toUpperCase() as Uppercase<SourceKind>,
          documentReference: header.reference.trim(),
          documentDate: header.date.trim() || undefined,
          lines,
        },
        source,
        user,
      ),
    onSuccess: () => {
      for (const key of [
        "products",
        "movements",
        "audit",
        "purchase-orders",
        "supplier-receipts",
        "inventory-cost",
      ]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  if (confirm.data && site) {
    return (
      <div>
        <PageHeader
          title={t("receipts.confirmed")}
          actions={<Button onClick={onClose}>{t("receipts.done")}</Button>}
        />
        <SupplierReceiptDetail detail={confirm.data} warehouse={site.name} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t("receipts.title")}
        description={t("receipts.actualHelp")}
        actions={
          <Button variant="secondary" disabled={confirm.isPending} onClick={onBack}>
            {t("receipts.back")}
          </Button>
        }
      />
      <Card className="space-y-4 p-4">
        <fieldset disabled={confirm.isPending} className="space-y-4">
          <p className="break-words text-sm">
            {supplier.name} · {t(`receiving.${kind}`)} {header.reference} · {source.name}
          </p>
          {fixedSite ? (
            <p>
              {t("purchaseOrders.warehouse")} · {fixedSite.name}
            </p>
          ) : (
            <label className="block max-w-sm space-y-1 text-sm">
              {t("purchaseOrders.warehouse")}
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={site?.id ?? ""}
                onChange={(event) => setSiteId(event.target.value)}
              >
                <option value="" disabled>
                  {t("purchaseOrders.chooseWarehouse")}
                </option>
                {sites.map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!fixedSite && warehouses.isError && (
            <p role="alert">
              {t("purchaseOrders.warehouseError")}{" "}
              <Button variant="outline" onClick={() => void warehouses.refetch()}>
                {t("receiving.retry")}
              </Button>
            </p>
          )}
          {!fixedSite && warehouses.isSuccess && sites.length === 0 && (
            <p>{t("purchaseOrders.noWarehouses")}</p>
          )}
          <p className="text-sm text-muted-foreground">{t("receipts.costHelp")}</p>
          {currencies.isError && (
            <p role="alert" className="text-sm">
              {t("receipts.costCurrencyError")}{" "}
              <Button variant="outline" onClick={() => void currencies.refetch()}>
                {t("receiving.retry")}
              </Button>
            </p>
          )}
          {site && !order && products.isPending && <p role="status">{t("receiving.working")}</p>}
          {products.isError && (
            <p role="alert">
              {t("receipts.matchError")}{" "}
              <Button variant="outline" onClick={() => void products.refetch()}>
                {t("receiving.retry")}
              </Button>
            </p>
          )}
          {(order || products.isSuccess) &&
            reviewed.map(
              ({
                line,
                product,
                orderLine,
                actualText,
                invalid,
                cost,
                invalidCost,
                trace,
                invalidTrace,
              }) => (
                <div key={line.id} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
                  <div className="break-words text-sm">
                    <p className="font-medium">
                      {product?.productName ?? line.part}{" "}
                      {product && <span className="font-mono text-xs">{line.part}</span>}
                    </p>
                    <p>{t("receipts.stated", { quantity: line.quantity, unit: line.unit })}</p>
                    {orderLine && (
                      <p>
                        {t("purchaseOrders.remaining")} ·{" "}
                        {formatQuantity(orderLine.remainingQty, language)}{" "}
                        {t(`stock.units.${orderLine.baseUnit}`)}
                      </p>
                    )}
                    {!product && (
                      <p className="text-destructive">{t("receipts.referenceChanged")}</p>
                    )}
                  </div>
                  {product && (
                    <label className="space-y-1 text-sm">
                      {t("receipts.actualUnit", { unit: t(`stock.units.${product.baseUnit}`) })}
                      <Input
                        inputMode="decimal"
                        maxLength={14}
                        value={actualText}
                        disabled={orderLine?.remainingQty === 0}
                        aria-invalid={invalid || undefined}
                        onChange={(event) =>
                          setActual({ ...actual, [line.id]: event.target.value })
                        }
                      />
                      {invalid && (
                        <span className="text-destructive">{t("receipts.quantityError")}</span>
                      )}
                    </label>
                  )}
                  {product && (
                    <>
                      <label className="space-y-1 text-sm">
                        {t("receipts.costPerUnit", { unit: t(`stock.units.${product.baseUnit}`) })}
                        <Input
                          inputMode="decimal"
                          maxLength={19}
                          value={cost.amount}
                          disabled={orderLine?.remainingQty === 0}
                          aria-invalid={invalidCost || undefined}
                          onChange={(event) =>
                            setCosts({
                              ...costs,
                              [line.id]: { ...cost, amount: event.target.value },
                            })
                          }
                        />
                      </label>
                      <label className="space-y-1 text-sm">
                        {t("receipts.costCurrency")}
                        <select
                          className="h-9 w-full rounded-md border border-input bg-background px-3"
                          value={cost.currency}
                          disabled={orderLine?.remainingQty === 0 || !currencies.data}
                          aria-invalid={invalidCost || undefined}
                          onChange={(event) =>
                            setCosts({
                              ...costs,
                              [line.id]: { ...cost, currency: event.target.value },
                            })
                          }
                        >
                          <option value="">{t("receipts.costCurrencyChoose")}</option>
                          {currencies.data?.map(({ code }) => (
                            <option value={code} key={code}>
                              {code}
                            </option>
                          ))}
                        </select>
                      </label>
                      {invalidCost && (
                        <p className="text-sm text-destructive sm:col-span-2">
                          {t("receipts.costError")}
                        </p>
                      )}
                      <label className="space-y-1 text-sm">
                        {t("receipts.lotOptional")}
                        <Input
                          maxLength={128}
                          value={trace.lotCode}
                          disabled={orderLine?.remainingQty === 0}
                          aria-invalid={invalidTrace || undefined}
                          onChange={(event) =>
                            setTraceability({
                              ...traceability,
                              [line.id]: { ...trace, lotCode: event.target.value },
                            })
                          }
                        />
                      </label>
                      <label className="space-y-1 text-sm">
                        {t("receipts.expiryOptional")}
                        <Input
                          type="date"
                          value={trace.expiryDate}
                          disabled={orderLine?.remainingQty === 0}
                          aria-invalid={invalidTrace || undefined}
                          onChange={(event) =>
                            setTraceability({
                              ...traceability,
                              [line.id]: { ...trace, expiryDate: event.target.value },
                            })
                          }
                        />
                      </label>
                      {invalidTrace && (
                        <p className="text-sm text-destructive sm:col-span-2">
                          {t("receipts.traceQuantityRequired")}
                        </p>
                      )}
                    </>
                  )}
                </div>
              ),
            )}
          {duplicateProducts && (
            <p role="alert" className="text-destructive">
              {t("receipts.duplicateLine")}
            </p>
          )}
          {confirm.isError && (
            <p role="alert" className="text-destructive">
              {t(errorKey(confirm.error))}
            </p>
          )}
          <Button disabled={!ready || confirm.isPending} onClick={() => setConfirmOpen(true)}>
            {t(confirm.isError ? "receipts.reviewRetry" : "receipts.reviewPost")}
          </Button>
        </fieldset>
      </Card>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("receipts.post")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("receipts.postDescription", { warehouse: site?.name ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("receipts.back")}</AlertDialogCancel>
            <Button
              disabled={!ready || confirm.isPending}
              onClick={() => {
                setConfirmOpen(false);
                confirm.mutate();
              }}
            >
              {t("receipts.post")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
