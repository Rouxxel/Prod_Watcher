import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/hooks/use-i18n";
import { DownloadProgress } from "@/components/common/DownloadProgress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  columns,
  openingStock,
  type Column,
  type OpeningPreview,
  type OpeningReceipt,
  type Sheet,
} from "@/services/opening-stock.service";
import { isApiError } from "@/services/api";
import { apiErrorReason } from "@/lib/api-error";
import { saveDownload } from "@/lib/download";
import type { User, Warehouse } from "@/types";

const pageSize = 25;
const rowErrors = new Set([
  "COLUMN_COUNT",
  "PRODUCT_REQUIRED",
  "UNKNOWN_SKU",
  "UNKNOWN_BARCODE",
  "PRODUCT_MISMATCH",
  "UNKNOWN_WAREHOUSE",
  "INVALID_UNIT",
  "BARCODE_UNIT_MISMATCH",
  "INVALID_QUANTITY",
]);
type Attempt = Pick<OpeningReceipt, "importKey" | "previewId">;

function readAttempt(storageKey: string): Attempt | null {
  try {
    const attempt = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (typeof attempt?.importKey === "string" && typeof attempt.previewId === "string")
      return attempt;
  } catch {
    /* A browser may disable session storage. */
  }
  return null;
}

function headersIn(sheet: string) {
  return sheet
    .replace(/^\uFEFF/, "")
    .split(/[\r\n]/, 1)[0]
    .split("\t")
    .filter(Boolean);
}

export function OpeningStockDialog({ user, warehouses }: { user: User; warehouses: Warehouse[] }) {
  const { t, language } = useI18n();
  const qc = useQueryClient();
  const storageKey = "prodwatch:opening-import:" + user.id + ":" + (user.ecosystemId ?? "");
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Sheet["columns"]>({});
  const [preview, setPreview] = useState<OpeningPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [receipt, setReceipt] = useState<OpeningReceipt | null>(null);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [templateLocation, setTemplateLocation] = useState("");
  const headers = [...new Set(headersIn(sheet))];
  const selectedLocation = templateLocation || warehouses[0]?.id || "";
  const templateDownload = useMutation({
    networkMode: "always",
    mutationFn: async (location: string) => {
      const data = columns.join("\t") + "\r\n\t\t" + location + "\tPIECE\t\r\n";
      saveDownload(
        new Blob([data], { type: "text/tab-separated-values;charset=utf-8" }),
        "opening-stock.tsv",
      );
    },
  });
  const entries = preview?.rows ?? [];
  const locations = [...new Set(entries.map((row) => row.warehouseName).filter(Boolean))];
  const source = { sheet, columns: mapping };
  function invalidate() {
    setPreview(null);
    setConfirmed(false);
    setPage(0);
    setReceipt(null);
    setIssue("");
  }
  function changeSheet(next: string) {
    const available = headersIn(next);
    setSheet(next);
    setMapping((old) =>
      Object.fromEntries(
        columns.flatMap((field) => {
          const value = old[field] || field;
          return available.includes(value) ? [[field, value]] : [];
        }),
      ),
    );
    invalidate();
  }
  function mapColumn(field: Column, value: string) {
    setMapping((old) => ({ ...old, [field]: value || undefined }));
    invalidate();
  }
  async function review() {
    setBusy(true);
    invalidate();
    try {
      const result = await openingStock.preview(source);
      setPreview(result);
      const firstError = result.rows.findIndex((row) => row.errors.length);
      setPage(Math.floor(Math.max(firstError, 0) / pageSize));
    } catch (err) {
      setIssue(isApiError(err) && [400, 422].includes(err.status) ? "badSheet" : "requestFailed");
    } finally {
      setBusy(false);
    }
  }
  function showReceipt(result: OpeningReceipt) {
    setReceipt(result);
    setPreview(null);
    setConfirmed(false);
    setSheet("");
    setMapping({});
    for (const key of ["products", "movements", "audit", "warehouses"])
      void qc.invalidateQueries({ queryKey: [key] });
  }
  async function post() {
    if (!confirmed || !preview?.valid || busy) return;
    setBusy(true);
    setIssue("");
    const current =
      attempt?.previewId === preview.previewId
        ? attempt
        : { importKey: crypto.randomUUID(), previewId: preview.previewId };
    setAttempt(current);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(current));
    } catch {
      /* Keep the in-memory retry key. */
    }
    try {
      showReceipt(await openingStock.apply(current.importKey, current.previewId, source));
    } catch (err) {
      const conflict = isApiError(err) && err.status === 409;
      if (conflict || (isApiError(err) && err.status === 422)) {
        invalidate();
        setIssue(
          isApiError(err) && err.code === "PREVIEW_ALREADY_APPLIED"
            ? "alreadyApplied"
            : "reviewAgain",
        );
      } else {
        setIssue("checkRetry");
      }
    } finally {
      setBusy(false);
    }
  }
  async function recover() {
    if (!attempt) return;
    setBusy(true);
    setIssue("");
    try {
      showReceipt(await openingStock.receipt(attempt.importKey));
    } catch (err) {
      setIssue(isApiError(err) && err.status === 404 ? "noReceipt" : "requestFailed");
    } finally {
      setBusy(false);
    }
  }
  const fmt = new Intl.NumberFormat(language, { maximumFractionDigits: 3 });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) setAttempt((current) => readAttempt(storageKey) ?? current);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">{t("opening.title")}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("opening.title")}</DialogTitle>
          <DialogDescription>{t("opening.instructions")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {attempt && (
            <Button variant="outline" onClick={recover}>
              {t("opening.recover")}
            </Button>
          )}
          {receipt && (
            <p role="status" className="text-success">
              {t("opening.posted", { count: receipt.postedRows })}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label>
              {t("opening.templateLocation")}
              <select
                value={selectedLocation}
                onChange={(e) => setTemplateLocation(e.target.value)}
                className="block rounded border bg-background p-2"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="outline"
              disabled={!selectedLocation || templateDownload.isPending}
              onClick={() => templateDownload.mutate(selectedLocation)}
            >
              {t("opening.template")}
            </Button>
            {templateDownload.isPending && <DownloadProgress />}
          </div>
          {templateDownload.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("common.downloadFailed")} {apiErrorReason(templateDownload.error)}
            </p>
          )}
          <label className="block">
            {t("opening.file")}
            <Input
              type="file"
              accept=".tsv,.txt,text/tab-separated-values,text/plain"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                invalidate();
                if (file.size > 8000000) {
                  setIssue("badSheet");
                  return;
                }
                setBusy(true);
                try {
                  const text = await file.text();
                  if (text.length > 2000000) {
                    setIssue("badSheet");
                    return;
                  }
                  changeSheet(text);
                } catch {
                  setIssue("badFile");
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          <label className="block">
            {t("opening.sheet")}
            <Textarea
              rows={4}
              value={sheet}
              maxLength={2000000}
              spellCheck={false}
              onChange={(e) => changeSheet(e.target.value)}
            />
          </label>
          {headers.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {columns.map((field) => (
                <label key={field} className="text-sm">
                  {t("opening." + field)}
                  <select
                    value={mapping[field] ?? ""}
                    onChange={(e) => mapColumn(field, e.target.value)}
                    className="block max-w-48 rounded border bg-background p-1"
                  >
                    <option value="">{t("opening.choose")}</option>
                    {headers.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <Button
            variant="secondary"
            disabled={
              !sheet ||
              !(mapping.sku || mapping.barcode) ||
              !mapping.warehouseId ||
              !mapping.unit ||
              !mapping.quantity
            }
            onClick={review}
          >
            {t("opening.preview")}
          </Button>
          {preview && (
            <>
              <p role="status">{t("opening.review", { count: entries.length })}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      {["row", "sku", "warehouseId", "quantity", "result"].map((k) => (
                        <th key={k} scope="col" className="p-1">
                          {t("opening." + k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entries.slice(page * pageSize, (page + 1) * pageSize).map((row) => (
                      <tr key={row.rowNumber} className="border-t">
                        <td className="p-1">{row.rowNumber}</td>
                        <td>{row.resolvedSku || row.sku || row.barcode}</td>
                        <td>{row.warehouseName || row.warehouse}</td>
                        <td>
                          {row.baseQuantity !== null && row.baseUnit
                            ? fmt.format(row.baseQuantity) + " " + t("stock.units." + row.baseUnit)
                            : row.quantity + " " + row.unit}
                        </td>
                        <td className="text-destructive">
                          {row.errors
                            .map((code) =>
                              t("opening." + (rowErrors.has(code) ? code : "invalidRow")),
                            )
                            .join(" · ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {entries.length > pageSize && (
                <div className="flex items-center gap-2">
                  <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                    {t("opening.previous")}
                  </Button>
                  <span>
                    {page + 1} / {Math.ceil(entries.length / pageSize)}
                  </span>
                  <Button
                    variant="outline"
                    disabled={(page + 1) * pageSize >= entries.length}
                    onClick={() => setPage(page + 1)}
                  >
                    {t("opening.next")}
                  </Button>
                </div>
              )}
              {preview.valid && (
                <>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    {t("opening.confirm", { locations: locations.join(", ") })}
                  </label>
                  <Button disabled={!confirmed} onClick={post}>
                    {t("opening.apply")}
                  </Button>
                </>
              )}
            </>
          )}
          {issue && (
            <p role="alert" className="text-destructive">
              {t("opening." + issue)}
            </p>
          )}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
