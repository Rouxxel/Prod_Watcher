import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { Package, DollarSign, AlertTriangle, ShoppingBag, Activity } from "lucide-react";
import { StatCard } from "@/components/common/StatCard";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useCatalog, useMovements, useTransactions, useWarehouses } from "@/hooks/queries";
import { useBusinessMode } from "@/hooks/use-business-mode";
import { useCurrentUser } from "@/hooks/use-current-user";
import { InventoryReportPanel } from "@/components/common/InventoryReportPanel";
import { addCurrencyTotal, formatCurrencyTotals } from "@/lib/currency-totals";
import { businessDayKey, dateTime, historicalAmount } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import type { StockMovement } from "@/types";
import { InventoryCost } from "./-inventory-cost";

export const Route = createFileRoute("/_app/")({
  component: DashboardPage,
});

const movementColor: Record<string, string> = {
  IN: "bg-success/15 text-success border-success/30",
  OUT: "bg-destructive/15 text-destructive border-destructive/30",
  TRANSFER: "bg-info/15 text-info border-info/30",
  ADJUSTMENT: "bg-warning/15 text-warning border-warning/30",
};

function DashboardPage() {
  const { t, language } = useI18n();
  const { baseCurrency, businessTimeZone } = useSettingsContext();
  const { data: currencies } = useCurrencies();
  const minorUnits = new Map(currencies?.map(({ code, minorUnits }) => [code, minorUnits]));
  const locations = useWarehouses();
  const { preference } = useBusinessMode();
  const { user } = useCurrentUser();
  const smallStore =
    !locations.isLoading && preference !== "multi" && (locations.data?.length ?? 0) <= 1;
  const catalog = useCatalog({ page: 0, size: smallStore ? 100 : 1 }, !locations.isLoading);
  const catalogPage = catalog.data;
  const completeCatalog =
    catalogPage && catalogPage.total === catalogPage.content.length
      ? catalogPage.content
      : undefined;
  const movements = useMovements();
  const transactions = useTransactions();

  const totalProducts = catalogPage?.total;
  const stockValue = new Map<string | null, number>();
  let lowStock = 0;
  for (const p of completeCatalog ?? []) {
    const onHand = p.stockByWarehouse
      ? Object.values(p.stockByWarehouse).reduce((sum, qty) => sum + qty, 0)
      : p.stock;
    addCurrencyTotal(stockValue, p.priceCurrency ?? "USD", p.price * onHand);
    if (locations.data?.length && onHand <= p.lowStockThreshold) lowStock++;
  }
  const today = businessDayKey(new Date(), businessTimeZone);
  const salesToday = new Map<string | null, number>();
  for (const sale of transactions.data ?? []) {
    if (sale.status === "completed" && businessDayKey(sale.timestamp, businessTimeZone) === today) {
      addCurrencyTotal(salesToday, sale.currency ?? null, sale.total);
    }
  }

  const productName = (m: StockMovement) =>
    m.productName ?? catalogPage?.content.find((p) => p.id === m.productId)?.name ?? m.productId;
  const userName = (m: StockMovement) => m.userName ?? "—";

  return (
    <div>
      <PageHeader
        title={t("stock.dashboard.title")}
        description={t("stock.dashboard.description")}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t("stock.dashboard.total")}
          value={totalProducts === undefined ? "—" : String(totalProducts)}
          icon={Package}
          hint={t("stock.dashboard.across")}
          accent
        />
        {completeCatalog && (
          <StatCard
            label={t("stock.dashboard.value")}
            value={formatCurrencyTotals(stockValue, language, baseCurrency, minorUnits)}
            icon={DollarSign}
            hint={t("stock.dashboard.valuation")}
          />
        )}
        {completeCatalog && (
          <StatCard
            label={t("stock.dashboard.alerts")}
            value={String(lowStock)}
            icon={AlertTriangle}
            hint={t("stock.dashboard.threshold")}
          />
        )}
        <StatCard
          label={t("stock.dashboard.sales")}
          value={formatCurrencyTotals(salesToday, language, baseCurrency, minorUnits)}
          icon={ShoppingBag}
          hint={t("stock.dashboard.completed")}
        />
      </div>

      {!!locations.data?.length && user?.role !== "cashier" && (
        <InventoryReportPanel linkWarehouses />
      )}
      <InventoryCost mode="stock" />

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">{t("stock.dashboard.movements")}</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {movements.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : (
              <div className="overflow-hidden rounded-md border border-border/70">
                {/* Header */}
                <div className="grid grid-cols-[1fr_120px_80px] items-center gap-2 border-b border-border/70 bg-muted/30 px-3 py-2 font-mono-retro text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                  <div>{t("stock.product")}</div>
                  <div className="text-center">{t("stock.type")}</div>
                  <div className="text-right">{t("stock.qty")}</div>
                </div>
                {/* Rows */}
                <ul className="divide-y divide-border/70 [&>li:nth-child(even)]:bg-muted/10">
                  {movements.data?.slice(0, 8).map((m) => (
                    <li
                      key={m.id}
                      className="grid grid-cols-[1fr_120px_80px] items-center gap-2 px-3 py-2.5"
                    >
                      <div className="min-w-0 border-r border-border/40 pr-2">
                        <div className="truncate text-sm font-medium">{productName(m)}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {t("stock.dashboard.by", {
                            name: userName(m),
                            date: dateTime(m.timestamp, language, businessTimeZone),
                          })}
                        </div>
                      </div>
                      <div className="flex justify-center border-r border-border/40">
                        <Badge variant="outline" className={movementColor[m.type]}>
                          {t(`stock.movement.${m.type}`)}
                        </Badge>
                      </div>
                      <div className="text-right text-sm font-semibold tabular-nums text-muted-foreground">
                        {m.qty > 0 ? `+${m.qty}` : m.qty}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("stock.dashboard.transactions")}</CardTitle>
          </CardHeader>
          <CardContent>
            {transactions.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {transactions.data?.slice(0, 5).map((transaction) => (
                  <li key={transaction.id} className="flex items-center justify-between py-3">
                    <div>
                      <div className="text-sm font-medium">#{transaction.id.toUpperCase()}</div>
                      <div className="text-xs text-muted-foreground">
                        {dateTime(transaction.timestamp, language, businessTimeZone)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-semibold tabular-nums">
                        {historicalAmount(
                          transaction.total,
                          language,
                          transaction.currency,
                          transaction.currency ? minorUnits.get(transaction.currency) : undefined,
                        )}
                      </div>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {t(`stock.transaction.${transaction.status}`)}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
