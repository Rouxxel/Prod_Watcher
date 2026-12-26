import { useEffect, useRef, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/PageHeader";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { ReceivingPreviewPanel } from "@/components/suppliers/ReceivingPreviewPanel";
import { SupplierReceiptHistory } from "@/components/suppliers/SupplierReceiptHistory";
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
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useWarehouses } from "@/hooks/queries";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { useSettingsContext } from "@/hooks/use-settings";
import { dateTime, shortId } from "@/lib/format";
import { isApiError } from "@/services/api";
import {
  purchaseOrdersService,
  type PurchaseOrder,
  type OrderLine,
  type OrderSummary,
  type OrderTransition,
  type Suggestion,
} from "@/services/purchase-orders.service";
import type { User, Warehouse } from "@/types";

export const Route = createFileRoute("/_app/purchase-orders")({ component: PurchaseOrdersPage });

type EditableLine = Pick<
  OrderLine,
  "productId" | "productName" | "sku" | "baseUnit" | "quantityPrecision" | "partNumber"
> & {
  quantityText: string;
};
type Editor = {
  order?: OrderSummary;
  supplierId: string;
  supplierName: string;
  lines: EditableLine[];
};

function PurchaseOrdersPage() {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const warehouses = useWarehouses(true);
  const [siteId, setSiteId] = useState("");
  const available = warehouses.data ?? [];
  const site =
    available.find(({ id }) => id === siteId) ??
    (available.length === 1 ? available[0] : undefined);
  return (
    <>
      <PageHeader title={t("purchaseOrders.title")} />
      {!user || warehouses.isPending ? (
        <TableSkeleton />
      ) : user.role === "cashier" ? (
        <p role="alert">{t("purchaseOrders.forbidden")}</p>
      ) : warehouses.isError ? (
        <LoadError
          message={t("purchaseOrders.warehouseError")}
          retry={() => void warehouses.refetch()}
        />
      ) : available.length === 0 ? (
        <p>{t("purchaseOrders.noWarehouses")}</p>
      ) : (
        <>
          <div className="mb-4 max-w-xs space-y-2">
            <Label htmlFor="purchase-warehouse">{t("purchaseOrders.warehouse")}</Label>
            <select
              id="purchase-warehouse"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={site?.id ?? ""}
              onChange={(event) => setSiteId(event.target.value)}
            >
              <option value="" disabled>
                {t("purchaseOrders.chooseWarehouse")}
              </option>
              {available.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {site && (
            <WarehouseOrders
              key={JSON.stringify([user.ecosystemId, user.id, user.role, site.id])}
              user={user}
              site={site}
            />
          )}
        </>
      )}
    </>
  );
}

function WarehouseOrders({ user, site }: { user: User; site: Warehouse }) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const queryClient = useQueryClient();
  const [suggestionPage, setSuggestionPage] = useState(0);
  const [orderPage, setOrderPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [receivingOrder, setReceivingOrder] = useState<PurchaseOrder>();
  const [showReceipts, setShowReceipts] = useState(false);
  const [editor, setEditor] = useState<Editor>();
  const [confirmation, setConfirmation] = useState<{
    order: OrderSummary;
    next: OrderTransition;
  }>();
  const [invalidQty, setInvalidQty] = useState(false);
  const editorTitle = useRef<HTMLHeadingElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const confirmationTrigger = useRef<HTMLButtonElement>(null);
  const editorOpen = !!editor;
  const writable = user.role !== "inspector";
  const scope = ["purchase-orders", user.ecosystemId, user.id, user.role, site.id];
  const detailKey = (id: string) => [...scope, "detail", id];
  const suggestions = useQuery({
    queryKey: [...scope, "suggestions", suggestionPage],
    queryFn: () => purchaseOrdersService.suggestions(site.id, suggestionPage),
    retry: false,
  });
  const orders = useQuery({
    queryKey: [...scope, "list", orderPage],
    queryFn: () => purchaseOrdersService.list(site.id, orderPage),
    retry: false,
  });
  const detail = useQuery({
    queryKey: detailKey(selectedId),
    queryFn: () => purchaseOrdersService.detail(site.id, selectedId),
    enabled: !!selectedId,
    retry: false,
  });

  useEffect(() => {
    if (editorOpen) editorTitle.current?.focus();
    else if (selectedId && !receivingOrder && !showReceipts) detailTitle.current?.focus();
  }, [editorOpen, selectedId, receivingOrder, showReceipts]);

  function reconcile(result: PurchaseOrder) {
    queryClient.setQueryData(detailKey(result.order.id), result);
    setSelectedId(result.order.id);
    void queryClient.invalidateQueries({ queryKey: scope });
  }

  const save = useMutation({
    mutationFn: ({
      draft,
      lines,
    }: {
      draft: Editor;
      lines: { productId: string; partNumber: string; quantity: number }[];
    }) =>
      draft.order
        ? purchaseOrdersService.edit(draft.order, lines, user)
        : purchaseOrdersService.create(site.id, draft.supplierId, lines, user),
    onSuccess: (order) => {
      setEditor(undefined);
      setOrderPage(0);
      reconcile(order);
    },
  });
  const transition = useMutation({
    mutationFn: ({ order, next }: { order: OrderSummary; next: OrderTransition }) =>
      purchaseOrdersService.transition(order, next, user),
    onSuccess: (order) => {
      setConfirmation(undefined);
      reconcile(order);
    },
  });
  const busy = save.isPending || transition.isPending;
  const quantity = (value: number, unit: OrderLine["baseUnit"]) =>
    `${formatQuantity(value, language)} ${t(`stock.units.${unit}`)}`;

  function addSuggestion(suggestion: Suggestion) {
    const line = { ...suggestion, quantityText: formatQuantity(suggestion.suggestedQty, "en") };
    setEditor((current) =>
      current
        ? { ...current, lines: [...current.lines, line] }
        : {
            supplierId: suggestion.supplierId,
            supplierName: suggestion.supplierName,
            lines: [line],
          },
    );
    setInvalidQty(false);
    save.reset();
  }

  function editDraft(order: PurchaseOrder) {
    setEditor({
      order: order.order,
      supplierId: order.order.supplierId,
      supplierName: order.order.supplierName,
      lines: order.lines.map((line) => ({
        ...line,
        quantityText: formatQuantity(line.requestedQty, "en"),
      })),
    });
    save.reset();
    setInvalidQty(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy || editor.lines.length === 0) return;
    const lines = [];
    for (const line of editor.lines) {
      const value = baseQuantity(line.quantityText, line, "BASE", "en");
      if (value === null) {
        setInvalidQty(true);
        return;
      }
      lines.push({ productId: line.productId, partNumber: line.partNumber, quantity: value });
    }
    setInvalidQty(false);
    save.mutate({ draft: editor, lines });
  }

  function reload() {
    save.reset();
    transition.reset();
    setConfirmation(undefined);
    setEditor(undefined);
    void detail.refetch();
  }

  const selected = detail.isError ? undefined : detail.data;
  if (showReceipts)
    return (
      <SupplierReceiptHistory site={site} user={user} onClose={() => setShowReceipts(false)} />
    );
  if (receivingOrder)
    return (
      <ReceivingPreviewPanel
        linked={{ order: receivingOrder, warehouse: site }}
        onClose={() => {
          setReceivingOrder(undefined);
          void detail.refetch();
        }}
      />
    );

  return (
    <div className="space-y-4">
      <Button variant="outline" onClick={() => setShowReceipts(true)}>
        {t("receipts.history")}
      </Button>
      {editor && (
        <Card className="gap-3 p-4">
          <h2 className="font-display font-semibold" ref={editorTitle} tabIndex={-1}>
            {t("purchaseOrders.draftTitle")}
          </h2>
          <p>{editor.supplierName}</p>
          <form onSubmit={submit} className="space-y-3">
            {editor.lines.map((line) => (
              <div key={line.productId} className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor={line.productId}>
                    {t("purchaseOrders.quantityFor", { product: line.productName })}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {line.partNumber} · {t(`stock.units.${line.baseUnit}`)}
                  </p>
                  <Input
                    id={line.productId}
                    className="w-32"
                    inputMode="decimal"
                    value={
                      language === "es" ? line.quantityText.replace(".", ",") : line.quantityText
                    }
                    maxLength={14}
                    disabled={busy}
                    onChange={(event) => {
                      const value = event.target.value.replace(",", ".");
                      setEditor({
                        ...editor,
                        lines: editor.lines.map((entry) =>
                          entry.productId === line.productId
                            ? { ...entry, quantityText: value }
                            : entry,
                        ),
                      });
                      setInvalidQty(false);
                      save.reset();
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    setEditor({
                      ...editor,
                      lines: editor.lines.filter((entry) => entry.productId !== line.productId),
                    })
                  }
                >
                  {t("purchaseOrders.remove", { product: line.productName })}
                </Button>
              </div>
            ))}
            {invalidQty && (
              <p role="alert" className="text-sm text-destructive">
                {t("purchaseOrders.invalidQuantity")}
              </p>
            )}
            <OperationError
              error={save.error}
              fallback={t("purchaseOrders.saveError")}
              reload={reload}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || editor.lines.length === 0}>
                {t("purchaseOrders.save")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setEditor(undefined)}
              >
                {t("purchaseOrders.dismiss")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="gap-3 p-4">
        <h2 className="font-display font-semibold">{t("purchaseOrders.suggestions")}</h2>
        {suggestions.isError ? (
          <LoadError
            message={t("purchaseOrders.suggestionError")}
            retry={() => void suggestions.refetch()}
          />
        ) : suggestions.isPending ? (
          <TableSkeleton />
        ) : suggestions.data.total === 0 ? (
          <p>{t("purchaseOrders.noSuggestions")}</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {(
                    [
                      "product",
                      "supplier",
                      "part",
                      "onHand",
                      "threshold",
                      "outstanding",
                      "suggested",
                    ] as const
                  ).map((key) => (
                    <TableHead key={key}>{t(`purchaseOrders.${key}`)}</TableHead>
                  ))}
                  {writable && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {suggestions.data.content.map((row) => {
                  const available =
                    !editor ||
                    (editor.supplierId === row.supplierId &&
                      editor.lines.length < 100 &&
                      !editor.lines.some(({ productId }) => productId === row.productId));
                  return (
                    <TableRow key={JSON.stringify([row.productId, row.supplierId, row.partNumber])}>
                      <TableCell>
                        {row.productName}
                        <div className="font-mono text-xs">{row.sku}</div>
                      </TableCell>
                      <TableCell>{row.supplierName}</TableCell>
                      <TableCell className="font-mono">{row.partNumber}</TableCell>
                      {[row.onHandQty, row.threshold, row.outstandingQty, row.suggestedQty].map(
                        (value, index) => (
                          <TableCell key={index} className="tabular-nums">
                            {quantity(value, row.baseUnit)}
                          </TableCell>
                        ),
                      )}
                      {writable && (
                        <TableCell>
                          {row.suggestedQty > 0 ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || !available || !!confirmation}
                              onClick={() => addSuggestion(row)}
                            >
                              {t(
                                editor ? "purchaseOrders.addToDraft" : "purchaseOrders.startDraft",
                              )}
                            </Button>
                          ) : (
                            <span className="text-sm text-muted-foreground">
                              {t("purchaseOrders.covered")}
                            </span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Paging
              page={suggestionPage}
              size={suggestions.data.size}
              total={suggestions.data.total}
              select={setSuggestionPage}
            />
          </>
        )}
      </Card>

      <Card className="gap-3 p-4">
        <h2 className="font-display font-semibold">{t("purchaseOrders.orders")}</h2>
        {orders.isError ? (
          <LoadError message={t("purchaseOrders.loadError")} retry={() => void orders.refetch()} />
        ) : orders.isPending ? (
          <TableSkeleton />
        ) : orders.data.total === 0 ? (
          <p>{t("purchaseOrders.noOrders")}</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("purchaseOrders.supplier")}</TableHead>
                  <TableHead>{t("purchaseOrders.status")}</TableHead>
                  <TableHead>{t("purchaseOrders.created")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.data.content.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>{order.supplierName}</TableCell>
                    <TableCell>{t(`purchaseOrders.state.${order.status}`)}</TableCell>
                    <TableCell>{dateTime(order.createdAt, language, businessTimeZone)}</TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !!editor}
                        aria-pressed={order.id === selectedId}
                        onClick={() => setSelectedId(order.id)}
                      >
                        {t("purchaseOrders.view", { id: shortId(order.id) })}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Paging
              page={orderPage}
              size={orders.data.size}
              total={orders.data.total}
              select={setOrderPage}
            />
          </>
        )}
      </Card>

      {!!selectedId && detail.isError && (
        <LoadError message={t("purchaseOrders.detailError")} retry={() => void detail.refetch()} />
      )}
      {!!selectedId && detail.isPending && <TableSkeleton />}
      {selected && (
        <Card className="gap-3 p-4">
          <h2 className="font-display font-semibold" ref={detailTitle} tabIndex={-1}>
            {t("purchaseOrders.detailTitle", { id: shortId(selectedId) })}
          </h2>
          <p>
            {selected.order.supplierName} · {t(`purchaseOrders.state.${selected.order.status}`)}
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("purchaseOrders.product")}</TableHead>
                {selected.order.status === "DRAFT" && (
                  <TableHead>{t("purchaseOrders.quantity")}</TableHead>
                )}
                <TableHead>{t("purchaseOrders.ordered")}</TableHead>
                <TableHead>{t("purchaseOrders.received")}</TableHead>
                <TableHead>{t("purchaseOrders.remaining")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {selected.lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell>
                    {line.productName}
                    <div className="font-mono text-xs">
                      {line.sku} · {line.partNumber}
                    </div>
                  </TableCell>
                  {selected.order.status === "DRAFT" && (
                    <TableCell className="tabular-nums">
                      {quantity(line.requestedQty, line.baseUnit)}
                    </TableCell>
                  )}
                  <TableCell className="tabular-nums">
                    {quantity(line.orderedQty, line.baseUnit)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {quantity(line.receivedQty, line.baseUnit)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {quantity(line.remainingQty, line.baseUnit)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {writable &&
            !editor &&
            (selected.order.status === "DRAFT" || selected.order.status === "ORDERED") && (
              <div className="flex flex-wrap gap-2">
                {selected.order.status === "DRAFT" && (
                  <Button variant="outline" disabled={busy} onClick={() => editDraft(selected)}>
                    {t("purchaseOrders.edit")}
                  </Button>
                )}
                {selected.order.status === "ORDERED" &&
                  selected.lines.some((line) => line.remainingQty > 0) && (
                    <Button disabled={busy} onClick={() => setReceivingOrder(selected)}>
                      {t("receipts.receiveOrder")}
                    </Button>
                  )}
                {(selected.order.status === "DRAFT"
                  ? (["ORDERED", "CANCELLED"] as const)
                  : (["CLOSED", "CANCELLED"] as const)
                ).map((next) => (
                  <Button
                    key={next}
                    variant={next === "ORDERED" ? "default" : "outline"}
                    disabled={busy}
                    onClick={(event) => {
                      confirmationTrigger.current = event.currentTarget;
                      transition.reset();
                      setConfirmation({ order: selected.order, next });
                    }}
                  >
                    {t(`purchaseOrders.action.${next}`)}
                  </Button>
                ))}
              </div>
            )}

          <h3 className="text-sm font-medium">{t("purchaseOrders.history")}</h3>
          <ol className="space-y-1 text-sm text-muted-foreground">
            {selected.history.map((event) => (
              <li key={event.status}>
                {t(`purchaseOrders.state.${event.status}`)} ·{" "}
                {dateTime(event.eventAt, language, businessTimeZone)}
                {" · "}
                <span title={event.actorId}>
                  {event.actorId === user.id ? user.name : shortId(event.actorId)}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <AlertDialog
        open={!!confirmation && !!selected}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(undefined);
        }}
      >
        {confirmation && selected && (
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const trigger = confirmationTrigger.current;
              if (trigger?.isConnected) trigger.focus();
              else detailTitle.current?.focus();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{t(`purchaseOrders.action.${confirmation.next}`)}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(`purchaseOrders.describe.${confirmation.next}`, { warehouse: site.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <OperationError
              error={transition.error}
              fallback={t("purchaseOrders.statusError")}
              reload={reload}
            />
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>{t("purchaseOrders.back")}</AlertDialogCancel>
              <Button disabled={busy} onClick={() => transition.mutate(confirmation)}>
                {t(`purchaseOrders.action.${confirmation.next}`)}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}

function OperationError({
  error,
  fallback,
  reload,
}: {
  error: unknown;
  fallback: string;
  reload: () => void;
}) {
  const { t } = useI18n();
  if (!error) return null;
  const code = isApiError(error) ? error.code : undefined;
  const reloadRequired = code === "PURCHASE_ORDER_STALE" || code === "PURCHASE_ORDER_STATUS";
  const message = reloadRequired
    ? t("purchaseOrders.stale")
    : code === "PURCHASE_ORDER_REFERENCE"
      ? t("purchaseOrders.reference")
      : code === "PURCHASE_ORDER_DUPLICATE_PRODUCT"
        ? t("purchaseOrders.duplicate")
        : code === "INVALID_QUANTITY"
          ? t("purchaseOrders.invalidQuantity")
          : fallback;
  return (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{message}</p>
      {reloadRequired && (
        <Button type="button" variant="outline" onClick={reload}>
          {t("purchaseOrders.reload")}
        </Button>
      )}
    </div>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="space-y-2">
      <p>{message}</p>
      <Button variant="outline" onClick={retry}>
        {t("purchaseOrders.retry")}
      </Button>
    </div>
  );
}

function Paging({
  page,
  size,
  total,
  select,
}: {
  page: number;
  size: number;
  total: number;
  select: (page: number) => void;
}) {
  const { t } = useI18n();
  if (total <= size && page === 0) return null;
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="outline" disabled={page === 0} onClick={() => select(page - 1)}>
        {t("purchaseOrders.previous")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={(page + 1) * size >= total}
        onClick={() => select(page + 1)}
      >
        {t("purchaseOrders.next")}
      </Button>
    </div>
  );
}
