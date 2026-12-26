import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { toastApiError } from "@/lib/api-error";
import { notify } from "@/lib/notify";
import { dateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import {
  inventoryReportService,
  type PdfSection,
  type ReportFilter,
  type ReportMovement,
  type ReportRow,
} from "@/services/inventory-report.service";
import { isApiError } from "@/services/api";
import type { Warehouse } from "@/types";

const pageSize = 50;
const sectionPdfs = [
  { section: "products", label: "stock.report.pdfProducts" },
  { section: "warehouses", label: "stock.report.pdfWarehouses" },
  { section: "stock-movements", label: "stock.report.pdfMovements" },
  { section: "inventory-audit", label: "stock.report.pdfAudit" },
] as const;
const pdfFilenames: Record<PdfSection, { en: string; es: string }> = {
  full: { en: "inventory", es: "inventario" },
  products: { en: "products", es: "productos" },
  warehouses: { en: "warehouses", es: "almacenes" },
  "stock-movements": { en: "stock-movements", es: "movimientos-de-inventario" },
  "inventory-audit": { en: "inventory-audit", es: "auditoria-de-inventario" },
};
type DownloadFormat = { format: "csv" | "xlsx" } | { format: "pdf"; section: PdfSection };

export function InventoryReportPanel({
  warehouses,
  cutoff,
  warehouseId,
  linkWarehouses = false,
}: {
  warehouses?: Warehouse[];
  cutoff?: string;
  warehouseId?: string;
  linkWarehouses?: boolean;
}) {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const [request, setRequest] = useState<ReportFilter>({
    cutoff,
    warehouseId,
    page: 0,
    size: pageSize,
  });
  const [day, setDay] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [detail, setDetail] = useState<{ row: ReportRow; cutoff: string } | null>(null);
  const report = useQuery({
    queryKey: ["inventory-report", user?.id, user?.ecosystemId, user?.role, request, revision],
    queryFn: () => inventoryReportService.list(request),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const snapshot = report.data;
  const download = useMutation({
    mutationFn: (
      options: DownloadFormat & {
        filter: ReportFilter;
        businessDay: string;
        language: "en" | "es";
      },
    ) => {
      const { filter, language: reportLanguage } = options;
      switch (options.format) {
        case "pdf":
          return inventoryReportService.downloadPdf(filter, reportLanguage, options.section);
        case "xlsx":
          return inventoryReportService.downloadWorkbook(filter, reportLanguage);
        case "csv":
          return inventoryReportService.download(filter);
      }
    },
    onSuccess: (blob, options) => {
      const { businessDay, format, language: reportLanguage } = options;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const fileName =
        format === "pdf"
          ? pdfFilenames[options.section][reportLanguage]
          : format === "xlsx" && reportLanguage === "es"
            ? "inventario"
            : "inventory";
      link.download = `${fileName}-${businessDay}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    },
    onError: (err, { format }) => {
      if (isApiError(err) && err.status === 404) {
        notify.error(t("stock.report.downloadError"), t("stock.report.cutoffUnavailable"));
      } else if (isApiError(err) && err.code === "REPORT_WORKBOOK_LIMIT") {
        notify.error(t("stock.report.downloadError"), t("stock.report.workbookLimit"));
      } else if (isApiError(err) && err.code === "REPORT_PDF_LIMIT") {
        notify.error(t("stock.report.downloadError"), t("stock.report.pdfLimit"));
      } else if (isApiError(err) && err.code === "REPORT_PDF_UNSUPPORTED_TEXT") {
        notify.error(t("stock.report.downloadError"), t("stock.report.pdfText"));
      } else {
        const key =
          format === "pdf"
            ? "stock.report.pdfError"
            : format === "xlsx"
              ? "stock.report.workbookError"
              : "stock.report.downloadError";
        toastApiError(err, t(key));
      }
    },
  });

  const downloadSnapshot = (options: DownloadFormat) => {
    if (!snapshot) return;
    download.mutate({
      ...options,
      filter: {
        cutoff: snapshot.cutoff,
        warehouseId: request.warehouseId,
        productId: request.productId,
      },
      businessDay: snapshot.businessDay,
      language,
    });
  };

  const startReport = (businessDay?: string) => {
    setDay(businessDay);
    setRequest({ warehouseId: request.warehouseId, businessDay, page: 0, size: pageSize });
    setRevision((current) => current + 1);
  };

  const changeReportPage = (page: number, site?: string) => {
    setDay(day ?? snapshot?.businessDay ?? request.businessDay);
    const pinnedCutoff = snapshot?.cutoff ?? request.cutoff;
    setRequest({
      cutoff: pinnedCutoff,
      businessDay: pinnedCutoff ? undefined : request.businessDay,
      warehouseId: site,
      page,
      size: pageSize,
    });
  };

  const columns = [
    { field: "opening", title: t("stock.report.opening") },
    { field: "movement", title: t("stock.report.movement") },
    { field: "closing", title: t("stock.report.closing") },
    { field: "inTransit", title: t("stock.report.inTransit") },
  ] as const;

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{t("stock.report.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startReport((day ?? snapshot?.businessDay ?? request.businessDay) || undefined);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="inventory-report-day">{t("stock.report.day")}</Label>
            <Input
              id="inventory-report-day"
              type="date"
              value={day ?? snapshot?.businessDay ?? ""}
              onChange={(event) => setDay(event.target.value)}
            />
          </div>
          {!!warehouses?.length && (
            <div className="space-y-1.5">
              <Label htmlFor="inventory-report-warehouse">{t("stock.warehouse")}</Label>
              <select
                id="inventory-report-warehouse"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={request.warehouseId ?? ""}
                disabled={report.isFetching}
                onChange={(event) => changeReportPage(0, event.target.value || undefined)}
              >
                <option value="">{t("stock.warehouses.all")}</option>
                {warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button type="submit" variant="outline" disabled={report.isFetching}>
            {t("stock.report.refresh")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!snapshot || download.isPending}
            onClick={() => downloadSnapshot({ format: "xlsx" })}
          >
            {t("stock.report.downloadWorkbook")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!snapshot || download.isPending}
            onClick={() => downloadSnapshot({ format: "csv" })}
          >
            {t("stock.report.download")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!snapshot || download.isPending}
            onClick={() => downloadSnapshot({ format: "pdf", section: "full" })}
          >
            {t("stock.report.downloadPdf")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" disabled={!snapshot || download.isPending}>
                {t("stock.report.downloadPdfSection")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {sectionPdfs.map(({ section, label }) => (
                <DropdownMenuItem
                  key={section}
                  onSelect={() => downloadSnapshot({ format: "pdf", section })}
                >
                  {t(label)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </form>
        {report.isPending && <p role="status">{t("management.loading")}</p>}
        {report.isError && (
          <p role="alert" className="text-sm text-destructive">
            {isApiError(report.error) && report.error.status === 404
              ? t("stock.report.cutoffUnavailable")
              : t("stock.report.loadError")}
          </p>
        )}
        {snapshot && (
          <>
            <p className="text-sm text-muted-foreground">
              {t("stock.report.asOf", {
                date: dateTime(snapshot.asOf, language, snapshot.businessTimeZone),
                zone: snapshot.businessTimeZone,
              })}
            </p>
            {!!snapshot.totals.length && (
              <Table>
                <caption className="mb-2 text-left text-sm font-medium">
                  {t("stock.report.totals")}
                </caption>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("stock.units.base")}</TableHead>
                    {columns.map(({ field, title }) => (
                      <TableHead key={field} className="text-right">
                        {title}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.totals.map((total) => (
                    <TableRow key={total.baseUnit}>
                      <TableCell>{t(`stock.units.${total.baseUnit}`)}</TableCell>
                      {columns.map(({ field }) => (
                        <TableCell key={field} className="text-right tabular-nums">
                          {total[field]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {snapshot.items.length > 0 ? (
              <Table>
                <caption className="mb-2 text-left text-sm font-medium">
                  {t("stock.report.breakdown")}
                </caption>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("stock.product")}</TableHead>
                    <TableHead>{t("stock.warehouse")}</TableHead>
                    <TableHead>{t("stock.units.base")}</TableHead>
                    {columns.map(({ field, title }) => (
                      <TableHead key={field} className="text-right">
                        {title}
                      </TableHead>
                    ))}
                    <TableHead>
                      <span className="sr-only">{t("management.actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.items.map((row) => (
                    <TableRow key={row.productId + ":" + row.warehouseId}>
                      <TableCell>
                        {row.productName}
                        <div className="text-xs text-muted-foreground">{row.sku}</div>
                      </TableCell>
                      <TableCell>
                        {linkWarehouses ? (
                          <Link
                            className="underline underline-offset-2"
                            to="/warehouses"
                            search={{ cutoff: snapshot.cutoff, reportWarehouseId: row.warehouseId }}
                            hash="warehouse-inventory-report"
                          >
                            {row.warehouseName}
                          </Link>
                        ) : (
                          row.warehouseName
                        )}
                      </TableCell>
                      <TableCell>{t(`stock.units.${row.baseUnit}`)}</TableCell>
                      {columns.map(({ field }) => (
                        <TableCell key={field} className="text-right tabular-nums">
                          {row[field]}
                        </TableCell>
                      ))}
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDetail({ row, cutoff: snapshot.cutoff })}
                        >
                          {t("stock.report.detail")}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p>{t("stock.report.empty")}</p>
            )}
            <ReportPagination
              data={snapshot}
              onPage={(page) => changeReportPage(page, request.warehouseId)}
              busy={report.isFetching}
            />
          </>
        )}
      </CardContent>
      {detail && <ReportDetail {...detail} onClose={() => setDetail(null)} />}
    </Card>
  );
}

function ReportPagination({
  data,
  onPage,
  busy,
}: {
  data: { page: number; size: number; total: number };
  onPage: (page: number) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(data.total / data.size));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm text-muted-foreground">
        {t("stock.catalog.page", { page: data.page + 1, pages, count: data.total })}
      </p>
      {pages > 1 && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={busy || data.page === 0}
            onClick={() => onPage(data.page - 1)}
          >
            {t("common.previous")}
          </Button>
          <Button
            variant="outline"
            disabled={busy || data.page + 1 >= pages}
            onClick={() => onPage(data.page + 1)}
          >
            {t("common.next")}
          </Button>
        </div>
      )}
    </div>
  );
}

function ReportDetail({
  row,
  cutoff,
  onClose,
}: {
  row: ReportRow;
  cutoff: string;
  onClose: () => void;
}) {
  const { user } = useCurrentUser();
  const { t, language } = useI18n();
  const [page, setPage] = useState(0);
  const request = {
    warehouseId: row.warehouseId,
    productId: row.productId,
    cutoff,
    page,
    size: pageSize,
  };
  const detail = useQuery({
    queryKey: ["inventory-report-movements", user?.id, user?.ecosystemId, user?.role, request],
    queryFn: () => inventoryReportService.movements(request),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const shipmentLabels = {
    DISPATCH: "stock.report.dispatch",
    RECEIPT: "stock.report.receipt",
    LOSS: "stock.report.loss",
  } as const;
  const label = (kind: ReportMovement["kind"]) =>
    kind === "DISPATCH" || kind === "RECEIPT" || kind === "LOSS"
      ? t(shipmentLabels[kind])
      : t(`stock.movement.${kind}`);
  const snapshot = detail.data;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("stock.report.detail")}</DialogTitle>
          <DialogDescription>
            {row.productName} · {row.warehouseName}
          </DialogDescription>
        </DialogHeader>
        {detail.isPending && <p role="status">{t("management.loading")}</p>}
        {detail.isError && <p role="alert">{t("stock.report.detailError")}</p>}
        {snapshot && (
          <>
            {snapshot.items.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("stock.type")}</TableHead>
                    <TableHead>{t("stock.report.posted")}</TableHead>
                    <TableHead className="text-right">{t("stock.report.movement")}</TableHead>
                    <TableHead className="text-right">{t("stock.report.inTransit")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.items.map((item) => (
                    <TableRow key={item.id + ":" + item.warehouseId}>
                      <TableCell>{label(item.kind)}</TableCell>
                      <TableCell>
                        {dateTime(item.occurredAt, language, snapshot.businessTimeZone)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{item.onHandDelta}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.inTransitDelta}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p>{t("stock.report.noMovements")}</p>
            )}
            <ReportPagination data={snapshot} onPage={setPage} busy={detail.isFetching} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
