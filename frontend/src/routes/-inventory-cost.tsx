import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { useWarehouses } from "@/hooks/queries";
import { useSettingsContext } from "@/hooks/use-settings";
import { businessDayKey } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isApiError } from "@/services/api";
import {
  costDecimal,
  inventoryCostService,
  type CostMethod,
  type CostMoney,
} from "@/services/inventory-cost.service";

const methodOptions = ["WEIGHTED_AVERAGE", "FIFO"] as const;
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3";

export function InventoryCost({ mode }: { mode: "stock" | "margin" }) {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const { businessTimeZone, isLoading: settingsLoading } = useSettingsContext();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [site, setSite] = useState("");
  const [page, setPage] = useState(0);
  const [month, setMonth] = useState<string>();
  const [selectedMethod, setSelectedMethod] = useState<CostMethod>();
  const permitted = user && ["admin", "warehouse_manager", "inspector"].includes(user.role);
  const businessMonth = month ?? businessDayKey(new Date(), businessTimeZone ?? "UTC").slice(0, 7);
  const locations = useWarehouses(!!permitted && open);
  const reportKey = ["inventory-cost", user?.ecosystemId, user?.id, user?.role];
  const stock = useQuery({
    queryKey: [...reportKey, "stock", site, page],
    queryFn: () => inventoryCostService.stock(site, page),
    enabled: !!permitted && open && mode === "stock",
    retry: false,
  });
  const margin = useQuery({
    queryKey: [...reportKey, "margin", site, businessMonth, businessTimeZone],
    queryFn: () => inventoryCostService.margin(site, businessMonth),
    enabled: !!permitted && open && mode === "margin" && !!businessMonth && !settingsLoading,
    retry: false,
  });
  const configure = useMutation({
    mutationFn: inventoryCostService.configure,
    onSuccess: () => {
      setSelectedMethod(undefined);
      void client.invalidateQueries({ queryKey: reportKey });
    },
    onError: (error) => {
      if (isApiError(error) && error.code === "INVENTORY_COST_METHOD_LOCKED") {
        setSelectedMethod(undefined);
        void stock.refetch();
      }
    },
  });

  if (!permitted) return null;
  const query = mode === "stock" ? stock : margin;
  const activeMethod = selectedMethod ?? stock.data?.costing.method;
  const amounts = (values: CostMoney[]) =>
    values.length
      ? values
          .map(({ amount, currency }) => `${costDecimal(amount, language)} ${currency}`)
          .join(" · ")
      : "—";

  return (
    <Card className="my-4 p-4">
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-lg font-semibold">{t(`cost.${mode}`)}</summary>
        {open && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm">
                {t("purchaseOrders.warehouse")}
                <select
                  className={selectClass}
                  value={site}
                  onChange={(event) => {
                    setSite(event.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">{t("cost.allSites")}</option>
                  {locations.data?.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {mode === "margin" && (
                <label className="grid gap-1 text-sm">
                  {t("cost.month")}
                  <input
                    className={selectClass}
                    type="month"
                    value={businessMonth}
                    onChange={(event) => setMonth(event.target.value)}
                  />
                </label>
              )}
            </div>
            {locations.isError && (
              <p role="alert" className="text-sm">
                {t("purchaseOrders.warehouseError")}{" "}
                <Button variant="outline" size="sm" onClick={() => void locations.refetch()}>
                  {t("receiving.retry")}
                </Button>
              </p>
            )}
            {query.isFetching && (
              <p role="status" className="text-sm">
                {t("cost.loading")}
              </p>
            )}
            {query.isError && (
              <p role="alert" className="text-sm">
                {t("cost.readError")}{" "}
                <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                  {t("receiving.retry")}
                </Button>
              </p>
            )}

            {mode === "stock" && stock.data && (
              <>
                <p className="text-sm">
                  {t("cost.methodCurrent", {
                    method: t(`cost.method.${stock.data.costing.method}`),
                  })}
                </p>
                {user.role === "admin" && (
                  <>
                    {!stock.data.costing.locked && (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1 text-sm">
                          {t("cost.method")}
                          <select
                            className={selectClass}
                            value={activeMethod}
                            disabled={configure.isPending}
                            onChange={(event) =>
                              setSelectedMethod(event.target.value as CostMethod)
                            }
                          >
                            {methodOptions.map((method) => (
                              <option key={method} value={method}>
                                {t(`cost.method.${method}`)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <Button
                          variant="outline"
                          disabled={
                            !activeMethod ||
                            activeMethod === stock.data.costing.method ||
                            configure.isPending
                          }
                          onClick={() => activeMethod && configure.mutate(activeMethod)}
                        >
                          {t("cost.saveMethod")}
                        </Button>
                      </div>
                    )}
                    <p className="text-sm text-muted-foreground">
                      {t(stock.data.costing.locked ? "cost.methodLocked" : "cost.methodHelp")}
                    </p>
                    {configure.isError && (
                      <p role="alert" className="text-sm text-destructive">
                        {t(
                          isApiError(configure.error) &&
                            configure.error.code === "INVENTORY_COST_METHOD_LOCKED"
                            ? "cost.methodLocked"
                            : "cost.methodError",
                        )}
                      </p>
                    )}
                  </>
                )}
                <p className="text-sm">
                  {t("cost.knownTotals")} · {amounts(stock.data.knownCost)}
                </p>
                {stock.data.unknownRows > 0 && (
                  <p className="text-sm text-warning">
                    {t("cost.unknownRows", { count: stock.data.unknownRows })}
                  </p>
                )}
                {stock.data.rows.length ? (
                  <Table aria-label={t("cost.stock")}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("purchaseOrders.warehouse")}</TableHead>
                        <TableHead>{t("purchaseOrders.product")}</TableHead>
                        <TableHead>{t("cost.onHand")}</TableHead>
                        <TableHead>{t("cost.unknownQuantity")}</TableHead>
                        <TableHead>{t("cost.knownCost")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stock.data.rows.map((row) => (
                        <TableRow key={`${row.productId}/${row.warehouseId}`}>
                          <TableCell>{row.warehouseName}</TableCell>
                          <TableCell>
                            {row.productName} <span className="font-mono text-xs">{row.sku}</span>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {costDecimal(row.quantity, language)} {t(`stock.units.${row.baseUnit}`)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {row.unknownQuantity === "0"
                              ? "—"
                              : costDecimal(row.unknownQuantity, language)}
                          </TableCell>
                          <TableCell className="tabular-nums">{amounts(row.knownCost)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm">{t("cost.noStock")}</p>
                )}
                {(page > 0 || stock.data.hasNext) && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      {t("receipts.previous")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!stock.data.hasNext}
                      onClick={() => setPage(page + 1)}
                    >
                      {t("receipts.next")}
                    </Button>
                  </div>
                )}
              </>
            )}

            {mode === "margin" && margin.data && (
              <>
                {margin.data.rows.length ? (
                  <>
                    <p className="text-sm">{t("cost.marginHelp")}</p>
                    <p className="text-sm">
                      {t("cost.nativeCogs")} · {amounts(margin.data.nativeCogs)}
                    </p>
                    <Table aria-label={t("cost.margin")}>
                      <TableHeader>
                        <TableRow>
                          {(
                            [
                              "currency",
                              "netRevenue",
                              "coveredRevenue",
                              "coveredCogs",
                              "coveredMargin",
                              "incomplete",
                            ] as const
                          ).map((key) => (
                            <TableHead key={key}>{t(`cost.${key}`)}</TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {margin.data.rows.map((row) => (
                          <TableRow key={row.currency ?? "unknown"}>
                            <TableCell>
                              {row.currency ?? t("shop.settlement.unknownCurrency")}
                            </TableCell>
                            {[
                              row.netRevenue,
                              row.coveredNetRevenue,
                              row.coveredCogs,
                              row.coveredMargin,
                            ].map((value, index) => (
                              <TableCell key={index} className="tabular-nums">
                                {costDecimal(value, language)}
                              </TableCell>
                            ))}
                            <TableCell>
                              {row.missingCostEvents > 0 && (
                                <p>{t("cost.missingEvents", { count: row.missingCostEvents })}</p>
                              )}
                              {row.currencyMismatchEvents > 0 && (
                                <p>
                                  {t("cost.currencyEvents", { count: row.currencyMismatchEvents })}
                                </p>
                              )}
                              {row.unknownCurrencyEvents > 0 && (
                                <p>
                                  {t("cost.unknownCurrencyEvents", {
                                    count: row.unknownCurrencyEvents,
                                  })}
                                </p>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {margin.data.undatedCorrections > 0 && (
                      <p className="text-sm text-warning">
                        {t("cost.undated", { count: margin.data.undatedCorrections })}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm">{t("cost.noSales")}</p>
                )}
              </>
            )}
          </div>
        )}
      </details>
    </Card>
  );
}
