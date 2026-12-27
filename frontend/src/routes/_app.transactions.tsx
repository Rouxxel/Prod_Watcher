import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { Receipt } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { FiscalDocumentsDialog } from "@/components/transactions/FiscalDocumentsDialog";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { EmptyState } from "@/components/common/EmptyState";
import { useTransactions } from "@/hooks/queries";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { historicalAmount, dateTime } from "@/lib/format";
import type { TransactionStatus } from "@/types";
import { Settlement } from "./-settlement";
import { InventoryCost } from "./-inventory-cost";

export const Route = createFileRoute("/_app/transactions")({
  component: TransactionsPage,
});

const statusStyle: Record<TransactionStatus, string> = {
  completed: "bg-success/15 text-success border-success/30",
  refunded: "bg-warning/15 text-warning border-warning/30",
  void: "bg-destructive/15 text-destructive border-destructive/30",
};

function shortId(id: string) {
  return id.length > 8 ? `${id.slice(0, 8).toUpperCase()}…` : id.toUpperCase();
}

function TransactionsPage() {
  const { t, language } = useI18n();
  const tx = useTransactions();
  const registry = useCurrencies();
  const { businessTimeZone } = useSettingsContext();

  return (
    <div>
      <PageHeader title={t("shop.transactions")} description={t("shop.history")} />
      <Settlement />
      <InventoryCost mode="margin" />
      <Card className="p-4">
        {tx.isLoading ? (
          <TableSkeleton rows={6} cols={7} />
        ) : tx.isError ? (
          <EmptyState
            icon={Receipt}
            title={t("shop.historyError")}
            description={t("shop.historyDenied")}
          />
        ) : (tx.data?.length ?? 0) === 0 ? (
          <EmptyState icon={Receipt} title={t("shop.noTransactions")} />
        ) : (
          <div className="overflow-hidden rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("shop.id")}</TableHead>
                  <TableHead>{t("shop.cashierPerson")}</TableHead>
                  <TableHead className="text-right">{t("shop.items")}</TableHead>
                  <TableHead className="text-right">{t("shop.total")}</TableHead>
                  <TableHead>{t("shop.status")}</TableHead>
                  <TableHead>{t("shop.when")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("shop.fiscal.title")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tx.data?.map((transaction) => (
                  <TableRow key={transaction.id}>
                    <TableCell className="font-medium">#{shortId(transaction.id)}</TableCell>
                    <TableCell className="text-muted-foreground" title={transaction.cashierId}>
                      {transaction.cashierName ?? shortId(transaction.cashierId)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {transaction.items.reduce((s, i) => s + i.qty, 0)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {historicalAmount(
                        transaction.total,
                        language,
                        transaction.currency,
                        registry.data?.find((entry) => entry.code === transaction.currency)
                          ?.minorUnits,
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={statusStyle[transaction.status]}>
                        {t(`shop.status.${transaction.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {dateTime(transaction.timestamp, language, businessTimeZone)}
                    </TableCell>
                    <TableCell className="text-right">
                      <FiscalDocumentsDialog
                        transactionId={transaction.id}
                        label={`#${shortId(transaction.id)}`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}
