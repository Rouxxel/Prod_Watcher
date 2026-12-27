import { useMutation } from "@tanstack/react-query";
import { DownloadProgress } from "@/components/common/DownloadProgress";
import { formatQuantity } from "@/components/products/stock-quantity";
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
import { useI18n } from "@/hooks/use-i18n";
import { useSettingsContext } from "@/hooks/use-settings";
import { apiErrorReason } from "@/lib/api-error";
import { dateTime } from "@/lib/format";
import { costDecimal } from "@/services/inventory-cost.service";
import { supplierReceiptsService, type Receipt } from "@/services/supplier-receipts.service";

export function SupplierReceiptDetail({
  detail,
  warehouse,
}: {
  detail: Receipt;
  warehouse: string;
}) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const { receipt, lines } = detail;
  const download = useMutation({
    networkMode: "always",
    mutationFn: () => supplierReceiptsService.download(receipt),
  });

  return (
    <Card className="gap-3 p-4">
      <h2 className="font-display font-semibold">
        {t(`receiving.${receipt.documentKind.toLowerCase()}`)} {receipt.documentReference}
      </h2>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t("receiving.directorySupplier")}</dt>
          <dd>{receipt.supplierName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("purchaseOrders.warehouse")}</dt>
          <dd>{warehouse}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("receipts.operator")}</dt>
          <dd className="break-all">{receipt.actorId}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("receipts.confirmedAt")}</dt>
          <dd>{dateTime(receipt.confirmedAt, language, businessTimeZone)}</dd>
        </div>
        {receipt.documentDate && (
          <div>
            <dt className="text-muted-foreground">{t("receiving.date")}</dt>
            <dd>{receipt.documentDate}</dd>
          </div>
        )}
        {receipt.orderId && (
          <div>
            <dt className="text-muted-foreground">{t("purchaseOrders.title")}</dt>
            <dd className="break-all">{receipt.orderId}</dd>
          </div>
        )}
      </dl>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("purchaseOrders.product")}</TableHead>
            <TableHead>{t("receipts.actual")}</TableHead>
            <TableHead>{t("receipts.costColumn")}</TableHead>
            <TableHead>{t("receipts.movement")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line) => (
            <TableRow key={line.movementId}>
              <TableCell>
                {line.productName} <span className="font-mono text-xs">{line.partNumber}</span>
                {line.lotCode && (
                  <div className="break-all text-xs text-muted-foreground">
                    {t("receipts.lotDetail", { lot: line.lotCode })}
                  </div>
                )}
                {line.expiryDate && (
                  <div className="text-xs text-muted-foreground">
                    {t("receipts.expiryDetail", { date: line.expiryDate })}
                  </div>
                )}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatQuantity(line.confirmedQty, language)} {t(`stock.units.${line.baseUnit}`)}
              </TableCell>
              <TableCell className="tabular-nums">
                {line.unitCost != null && line.costCurrency
                  ? `${costDecimal(line.unitCost, language)} ${line.costCurrency}`
                  : t("receipts.costUnknown")}
              </TableCell>
              <TableCell className="font-mono text-xs">{line.movementId}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
          {t("receipts.download")}
        </Button>
        <span className="break-all text-sm">{receipt.sourceName}</span>
        {download.isPending && <DownloadProgress />}
      </div>
      {download.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("receipts.downloadError")} {apiErrorReason(download.error)}
        </p>
      )}
    </Card>
  );
}
