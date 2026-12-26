import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/PageHeader";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useI18n } from "@/hooks/use-i18n";
import { useSettingsContext } from "@/hooks/use-settings";
import { dateTime } from "@/lib/format";
import { supplierReceiptsService } from "@/services/supplier-receipts.service";
import type { User, Warehouse } from "@/types";
import { SupplierReceiptDetail } from "./SupplierReceiptDetail";

export function SupplierReceiptHistory({
  site,
  user,
  onClose,
}: {
  site: Warehouse;
  user: User;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const scope = ["supplier-receipts", user.ecosystemId, user.id, user.role, site.id];
  const history = useQuery({
    queryKey: [...scope, "list", page],
    queryFn: () => supplierReceiptsService.list(site.id, page),
    retry: false,
  });
  const detail = useQuery({
    queryKey: [...scope, selected],
    queryFn: () => supplierReceiptsService.detail(site.id, selected),
    enabled: !!selected,
    retry: false,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("receipts.history")}
        description={site.name}
        actions={
          <Button variant="secondary" onClick={onClose}>
            {t("receipts.backToOrders")}
          </Button>
        }
      />
      {history.isPending && <TableSkeleton />}
      {history.isError && (
        <p role="alert">
          {t("receipts.historyError")}{" "}
          <Button variant="outline" onClick={() => void history.refetch()}>
            {t("receiving.retry")}
          </Button>
        </p>
      )}
      {history.data && (
        <Card className="gap-3 p-4">
          {history.data.content.length === 0 ? (
            <p>{t("receipts.empty")}</p>
          ) : (
            <ul className="space-y-2">
              {history.data.content.map((receipt) => (
                <li
                  key={receipt.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span className="break-all">
                    {receipt.supplierName} · {t(`receiving.${receipt.documentKind.toLowerCase()}`)}{" "}
                    {receipt.documentReference} ·{" "}
                    {dateTime(receipt.confirmedAt, language, businessTimeZone)}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={selected === receipt.id}
                    onClick={() => setSelected(receipt.id)}
                  >
                    {t("receipts.open", { reference: receipt.documentReference })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {(page > 0 || history.data.hasNext) && (
            <div className="flex gap-2">
              <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                {t("receipts.previous")}
              </Button>
              <Button
                variant="outline"
                disabled={!history.data.hasNext}
                onClick={() => setPage(page + 1)}
              >
                {t("receipts.next")}
              </Button>
            </div>
          )}
        </Card>
      )}
      {selected && detail.isPending && <TableSkeleton />}
      {detail.isError && (
        <p role="alert">
          {t("receipts.historyError")}{" "}
          <Button variant="outline" onClick={() => void detail.refetch()}>
            {t("receiving.retry")}
          </Button>
        </p>
      )}
      {!detail.isError && detail.data && (
        <SupplierReceiptDetail detail={detail.data} warehouse={site.name} />
      )}
    </div>
  );
}
