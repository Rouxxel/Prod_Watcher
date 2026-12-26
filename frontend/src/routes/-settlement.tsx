import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Receipt } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/TableSkeleton";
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
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { useWarehouses } from "@/hooks/queries";
import { useSettingsContext } from "@/hooks/use-settings";
import { businessDayKey, dateTime } from "@/lib/format";
import { isApiError } from "@/services/api";
import {
  transactionsService,
  type ProductRanking,
  type SalesSummaryRow,
  type SettlementRow,
} from "@/services/transactions.service";

type Mode = "daily" | "monthly" | "bestSellers" | "close";
const liveModes = ["daily", "monthly", "bestSellers"] as const;

const printStyles = `
  body:has([data-settlement-print]) :not([data-settlement-print], [data-settlement-print] *, :has([data-settlement-print])) {
    display: none !important;
  }
  html, body, body :has([data-settlement-print]), [data-settlement-print], [data-settlement-print] * {
    color: black !important;
    background: white !important;
    overflow: visible !important;
  }
  body :has([data-settlement-print]) {
    display: block !important;
    position: static !important;
    height: auto !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    box-shadow: none !important;
    border: none !important;
  }
  [data-settlement-print] tr { break-inside: avoid; }
`;

export function Settlement() {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const warehouses = useWarehouses(true);
  const { businessTimeZone, isLoading: settingsLoading } = useSettingsContext();
  const client = useQueryClient();
  const [selectedMode, setMode] = useState<Mode>("daily");
  const [selectedDate, setSelectedDate] = useState<string>();
  const [selectedMonth, setSelectedMonth] = useState<string>();
  const [selectedSite, setSelectedSite] = useState("");
  const [selectedFrom, setSelectedFrom] = useState<string>();
  const [selectedTo, setSelectedTo] = useState<string>();
  const [rankBy, setRankBy] = useState<"units" | "netSales">("units");
  const admin = user?.role === "admin";
  const mode = selectedMode === "close" && !admin ? "daily" : selectedMode;
  const today = businessDayKey(new Date(), businessTimeZone ?? "UTC");
  const businessDate = selectedDate ?? today;
  const businessMonth = selectedMonth ?? (businessDate || today).slice(0, 7);
  const from = selectedFrom ?? `${today.slice(0, 7)}-01`;
  const to = selectedTo ?? today;
  const validRange = Boolean(from && to && from <= to);
  const warehouseId = warehouses.data?.some((site) => site.id === selectedSite) ? selectedSite : "";
  const reportKey = ["transactions", "settlement", user?.id, user?.ecosystemId, user?.role];
  const closeKey = [...reportKey, "close"];
  const enabled = !!user && !settingsLoading;
  const daily = useQuery({
    queryKey: [...reportKey, "day", businessDate, warehouseId, businessTimeZone],
    queryFn: () => transactionsService.settlement(businessDate, warehouseId),
    enabled: enabled && mode === "daily" && !!businessDate,
  });
  const monthly = useQuery({
    queryKey: [...reportKey, "month", businessMonth, warehouseId, businessTimeZone],
    queryFn: () => transactionsService.monthlySettlement(businessMonth, warehouseId),
    enabled: enabled && mode === "monthly" && !!businessMonth,
  });
  const bestSellers = useQuery({
    queryKey: [...reportKey, "bestSellers", from, to, warehouseId, businessTimeZone],
    queryFn: () => transactionsService.bestSellers(from, to, warehouseId),
    enabled: enabled && mode === "bestSellers" && validRange,
  });
  const saved = useQuery({
    queryKey: [...closeKey, businessDate],
    queryFn: () => transactionsService.savedClose(businessDate),
    enabled: enabled && mode === "close" && !!businessDate,
  });
  const close = useMutation({
    mutationFn: transactionsService.closeSettlement,
    onSuccess: async (value, date) => {
      await client.cancelQueries({ queryKey: [...closeKey, date] });
      client.setQueryData([...closeKey, date], value);
    },
  });
  const query = { daily, monthly, bestSellers, close: saved }[mode];
  const snapshot = mode === "close" ? saved.data : null;
  const dayReport = mode === "daily" ? daily.data : snapshot?.report;
  const summary = mode === "monthly" ? monthly.data : null;
  const ranking = mode === "bestSellers" ? bestSellers.data : null;
  const zone =
    dayReport?.timeZone ?? summary?.timeZone ?? ranking?.timeZone ?? businessTimeZone ?? "UTC";
  const sales = dayReport?.sales ?? summary?.rows ?? [];
  const tenders = dayReport?.rows ?? [];
  const undated = dayReport?.undatedCorrections ?? summary?.undatedCorrections ?? 0;
  const closeError = mode === "close" && close.variables === businessDate ? close.error : null;
  const dateSelected =
    mode === "bestSellers" ? validRange : mode === "monthly" ? !!businessMonth : !!businessDate;
  const numberFormat = new Intl.NumberFormat(language === "es" ? "es-VE" : "en-US");
  const separator = numberFormat.formatToParts(1.1).find((part) => part.type === "decimal")!.value;

  function formatValues(values: string[]) {
    const scale = Math.max(...values.map((value) => value.split(".")[1]?.length ?? 0));
    return values.map((value) => {
      const negative = value.startsWith("-");
      const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
      return `${negative ? "-" : ""}${numberFormat.format(BigInt(whole))}${scale ? separator + fraction.padEnd(scale, "0") : ""}`;
    });
  }

  function siteLabel(row: SalesSummaryRow | SettlementRow) {
    const sites = row.warehouseIds
      .map((id) => {
        const name = snapshot
          ? snapshot.warehouseNames[id]
          : warehouses.data?.find((site) => site.id === id)?.name;
        return name ?? id;
      })
      .join(", ");
    return row.attribution === "SINGLE_SITE"
      ? sites
      : t(`shop.settlement.${row.attribution}`, { sites });
  }

  function salesTable(rows: SalesSummaryRow[], label: string) {
    return (
      <div className="rounded-md border border-border">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("shop.warehouse")}</TableHead>
              <TableHead>{t("shop.payment.currency")}</TableHead>
              {["sales", "refunds", "voids", "netSales", "taxCollected"].map((key) => (
                <TableHead key={key} className="text-right">
                  {t(`shop.settlement.${key}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={`${row.attribution}/${row.warehouseIds.join(",")}/${row.currency}`}>
                <TableCell>{siteLabel(row)}</TableCell>
                <TableCell>{row.currency ?? t("shop.settlement.unknownCurrency")}</TableCell>
                {formatValues([row.sales, row.refunds, row.voids, row.net, row.taxCollected]).map(
                  (value, index) => (
                    <TableCell key={index} className="text-right tabular-nums">
                      {value}
                    </TableCell>
                  ),
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  function rankingTable(group: ProductRanking<string>) {
    const label = rankBy === "units" ? t(`stock.units.${group.denomination}`) : group.denomination;
    return (
      <div key={group.denomination} className="space-y-1">
        <h3 className="font-medium">{label}</h3>
        <div className="rounded-md border border-border">
          <Table aria-label={label}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("shop.bestSellers.rank")}</TableHead>
                <TableHead>{t("shop.bestSellers.product")}</TableHead>
                <TableHead className="text-right">{t(`shop.bestSellers.${rankBy}`)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {group.rows.map((row, index) => (
                <TableRow key={row.productId}>
                  <TableCell className="tabular-nums">{numberFormat.format(index + 1)}</TableCell>
                  <TableCell className="whitespace-normal break-words">
                    <div>{row.name ?? row.sku ?? row.productId}</div>
                    {row.name && row.sku && <div className="text-muted-foreground">{row.sku}</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatValues([row.total])[0]}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  }

  return (
    <Card className="mb-4 space-y-4 p-4" role="region" aria-labelledby="settlement-heading">
      <h2 id="settlement-heading" className="text-lg font-semibold">
        {t("shop.settlement.title")}
      </h2>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={t("shop.settlement.reportType")}
      >
        {(admin ? ([...liveModes, "close"] as const) : liveModes).map((option) => (
          <Button
            key={option}
            type="button"
            variant={mode === option ? "default" : "outline"}
            aria-pressed={mode === option}
            onClick={() => setMode(option)}
          >
            {t(`shop.settlement.mode.${option}`)}
          </Button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("shop.settlement.cutoff", { zone })}</p>
      <div className="flex flex-wrap items-end gap-3">
        {mode === "bestSellers" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="ranking-from">{t("shop.bestSellers.from")}</Label>
              <Input
                id="ranking-from"
                type="date"
                value={from}
                onChange={(event) => setSelectedFrom(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ranking-to">{t("shop.bestSellers.to")}</Label>
              <Input
                id="ranking-to"
                type="date"
                value={to}
                onChange={(event) => setSelectedTo(event.target.value)}
              />
            </div>
          </>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="settlement-date">
              {t(mode === "monthly" ? "shop.settlement.month" : "shop.settlement.date")}
            </Label>
            {mode === "monthly" ? (
              <Input
                key="month"
                id="settlement-date"
                type="month"
                value={businessMonth}
                onChange={(event) => setSelectedMonth(event.target.value)}
              />
            ) : (
              <Input
                key="date"
                id="settlement-date"
                type="date"
                value={businessDate}
                onChange={(event) => setSelectedDate(event.target.value)}
              />
            )}
          </div>
        )}
        {mode !== "close" && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="settlement-site">{t("shop.warehouse")}</Label>
            <select
              id="settlement-site"
              className="block h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={warehouseId}
              onChange={(event) => setSelectedSite(event.target.value)}
            >
              <option value="">{t("shop.settlement.allSites")}</option>
              {warehouses.data?.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {mode === "bestSellers" && (
          <div className="space-y-1.5">
            <Label htmlFor="ranking-metric">{t("shop.bestSellers.rankBy")}</Label>
            <select
              id="ranking-metric"
              className="block h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={rankBy}
              onChange={(event) => setRankBy(event.target.value === "units" ? "units" : "netSales")}
            >
              <option value="units">{t("shop.bestSellers.units")}</option>
              <option value="netSales">{t("shop.bestSellers.netSales")}</option>
            </select>
          </div>
        )}
      </div>
      {!dateSelected ? (
        <p className="text-sm text-muted-foreground">
          {t(
            {
              bestSellers: "shop.bestSellers.invalidRange",
              monthly: "shop.settlement.chooseMonth",
              daily: "shop.settlement.chooseDate",
              close: "shop.settlement.chooseDate",
            }[mode],
          )}
        </p>
      ) : query.isPending ? (
        <TableSkeleton rows={2} cols={7} />
      ) : query.isError ? (
        <div className="space-y-2" role="alert">
          <EmptyState icon={Receipt} title={t("shop.settlement.error")} />
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("shop.settlement.retry")}
          </Button>
        </div>
      ) : ranking ? (
        <div className="space-y-4">
          {ranking.undatedCorrections > 0 && (
            <p role="status" className="text-sm text-warning">
              {t("shop.settlement.undated", { count: ranking.undatedCorrections })}
            </p>
          )}
          {(rankBy === "units" ? ranking.unitsIncomplete : ranking.netSalesIncomplete) && (
            <p role="status" className="text-sm text-warning">
              {t(`shop.bestSellers.incomplete.${rankBy}`)}
            </p>
          )}
          {(rankBy === "units" ? ranking.byUnits : ranking.byNetSales).map(rankingTable)}
          {!(rankBy === "units" ? ranking.byUnits : ranking.byNetSales).length && (
            <EmptyState icon={Receipt} title={t("shop.bestSellers.empty")} />
          )}
        </div>
      ) : mode === "close" && !snapshot ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t(businessDate >= today ? "shop.settlement.dayOpen" : "shop.settlement.noClose")}
          </p>
          {closeError && (
            <p className="text-sm text-destructive" role="alert">
              {t(
                isApiError(closeError) && closeError.code === "SETTLEMENT_DAY_OPEN"
                  ? "shop.settlement.dayOpen"
                  : "shop.settlement.closeError",
              )}
            </p>
          )}
          {businessDate < today && (
            <Button onClick={() => close.mutate(businessDate)} disabled={close.isPending}>
              {t(close.isPending ? "shop.settlement.saving" : "shop.settlement.saveClose")}
            </Button>
          )}
        </div>
      ) : (
        <>
          {snapshot && (
            <>
              <Button variant="outline" onClick={() => window.print()}>
                {t("shop.settlement.printClose")}
              </Button>
              <style media="print">{printStyles}</style>
            </>
          )}
          <div className="space-y-4" data-settlement-print={snapshot ? "" : undefined}>
            {snapshot && (
              <div>
                <h3 className="font-semibold">{t("shop.settlement.mode.close")}</h3>
                <p className="text-sm">
                  {t("shop.settlement.savedClose", {
                    day: snapshot.report.businessDate,
                    closedAt: dateTime(snapshot.closedAt, language, zone),
                    zone,
                  })}
                </p>
              </div>
            )}
            {sales.length > 0 && salesTable(sales, t("shop.settlement.salesTotals"))}
            {!!summary?.days.length && (
              <details>
                <summary className="cursor-pointer font-medium">
                  {t("shop.settlement.days")}
                </summary>
                {summary.days.map((day) => (
                  <div key={day.businessDate} className="mt-3 space-y-1">
                    <h3 className="text-sm font-medium">{day.businessDate}</h3>
                    {salesTable(day.rows, day.businessDate)}
                  </div>
                ))}
              </details>
            )}
            {tenders.length > 0 && (
              <>
                <h3 className="font-medium">{t("shop.settlement.tenderTotals")}</h3>
                <div className="rounded-md border border-border">
                  <Table aria-label={t("shop.settlement.tenderTotals")}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("shop.warehouse")}</TableHead>
                        <TableHead>{t("shop.payment.currency")}</TableHead>
                        <TableHead>{t("shop.payment.method")}</TableHead>
                        <TableHead className="text-right">
                          {t("shop.settlement.received")}
                        </TableHead>
                        <TableHead className="text-right">{t("shop.payment.change")}</TableHead>
                        <TableHead className="text-right">
                          {t("shop.settlement.corrections")}
                        </TableHead>
                        <TableHead className="text-right">{t("shop.settlement.net")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tenders.map((row) => (
                        <TableRow
                          key={`${row.attribution}/${row.warehouseIds.join(",")}/${row.currency}/${row.method}`}
                        >
                          <TableCell>{siteLabel(row)}</TableCell>
                          <TableCell>
                            {row.currency ?? t("shop.settlement.unknownCurrency")}
                          </TableCell>
                          <TableCell>
                            {row.method === "UNCLASSIFIED"
                              ? t("shop.settlement.unclassified")
                              : t(`shop.payment.method.${row.method}`)}
                          </TableCell>
                          {formatValues([row.received, row.change, row.corrections, row.net]).map(
                            (value, index) => (
                              <TableCell key={index} className="text-right tabular-nums">
                                {value}
                              </TableCell>
                            ),
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <p className="text-sm text-muted-foreground">{t("shop.settlement.attribution")}</p>
                {tenders.some((row) => row.method === "UNCLASSIFIED") && (
                  <p className="text-sm text-muted-foreground">{t("shop.settlement.legacy")}</p>
                )}
              </>
            )}
            {undated > 0 && (
              <p role="status" className="text-sm text-warning">
                {t("shop.settlement.undated", { count: undated })}
              </p>
            )}
            {!sales.length && !tenders.length && (
              <EmptyState
                icon={Receipt}
                title={t(
                  mode === "monthly" ? "shop.settlement.emptyMonth" : "shop.settlement.empty",
                )}
              />
            )}
          </div>
        </>
      )}
    </Card>
  );
}
