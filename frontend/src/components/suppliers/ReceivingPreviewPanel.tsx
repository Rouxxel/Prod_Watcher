import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { isApiError } from "@/services/api";
import { receivingPreviewService } from "@/services/receiving-preview.service";
import { suppliersService } from "@/services/suppliers.service";
import type { PurchaseOrder } from "@/services/purchase-orders.service";
import type { SourceKind } from "@/services/supplier-receipts.service";
import type { Warehouse } from "@/types";
import { ReceivingColumnMapping } from "./ReceivingColumnMapping";
import { SupplierReceiptConfirmation } from "./SupplierReceiptConfirmation";
import {
  blankHeader,
  blankLine,
  dateIsReadable,
  decimalIsReadable,
  headerFields,
  lineFields,
  lookupPart,
  MAX_CELL,
  MAX_LINES,
  MIB,
  parseTable,
  type HeaderField,
  type Line,
  type Mapping,
} from "./receiving-document";

type Format = "csv" | "tsv" | "pdf" | "photo";
type Source = { format: Format; text: string };
type Failure =
  "limit" | "unreadable" | "format" | "pdfRetry" | "matchRetry" | "supplierUnavailable";
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

async function photoType(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const chunk = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes[0] === 137 && chunk(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (chunk(0, 4) === "RIFF" && chunk(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

function failureFor(error: unknown, fallback: Failure): Failure {
  if (isApiError(error)) {
    if (error.code === "RECEIVING_DOCUMENT_LIMIT" || error.status === 413) return "limit";
    if (error.code === "RECEIVING_DOCUMENT_UNREADABLE") return "unreadable";
    if (error.code === "SUPPLIER_ARCHIVED" || error.status === 404) return "supplierUnavailable";
  }
  if (error instanceof Error && ["limit", "unreadable", "format"].includes(error.message)) {
    return error.message as Failure;
  }
  return fallback;
}

export function ReceivingPreviewPanel({
  onClose,
  linked,
}: {
  onClose: () => void;
  linked?: { order: PurchaseOrder; warehouse: Warehouse };
}) {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const uid = useId();
  const supplierInput = useRef<HTMLSelectElement>(null);
  const nextId = useRef(0);
  const profiles = useRef(new Map<string, Mapping>());
  const directory = useQuery({
    queryKey: ["suppliers", user?.ecosystemId, user?.id, user?.role, "", false],
    queryFn: () => suppliersService.search("", false),
    enabled: !linked && user?.role === "admin",
    retry: false,
  });
  const [supplierId, setSupplier] = useState(linked?.order.order.supplierId ?? "");
  const selectedSupplier = linked
    ? { id: linked.order.order.supplierId, name: linked.order.order.supplierName }
    : directory.data?.find((supplier) => supplier.id === supplierId);
  const linkedScope = linked
    ? { warehouseId: linked.warehouse.id, orderId: linked.order.order.id }
    : undefined;
  const [kind, setKind] = useState<SourceKind>("delivery");
  const [file, setFile] = useState<File>();
  const [source, setSource] = useState<Source>();
  const [image, setImage] = useState<Blob>();
  const [imageUrl, setImageUrl] = useState<string>();
  const [separator, setSeparator] = useState(",");
  const [failure, setFailure] = useState<Failure>();
  const [working, setWorking] = useState(false);
  const [header, setHeader] = useState(blankHeader);
  const [headerConflicts, setHeaderConflicts] = useState<HeaderField[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [matches, setMatches] = useState<Record<string, string>>();
  const [matchFailed, setMatchFailed] = useState<Failure>();
  const [confirmationOpen, setConfirmationOpen] = useState(false);

  useEffect(() => {
    supplierInput.current?.focus();
  }, []);
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const { table, tableError } = useMemo(() => {
    if (!source?.text) return {};
    try {
      return { table: parseTable(source.text, separator, source.format !== "pdf") };
    } catch (error) {
      return { tableError: failureFor(error, "unreadable") };
    }
  }, [source, separator]);

  const sourceMismatch = Boolean(
    header.supplier.trim() &&
    selectedSupplier &&
    header.supplier.trim().toLowerCase() !== selectedSupplier.name.toLowerCase(),
  );
  const counts = new Map<string, number>();
  for (const { part } of lines) if (lookupPart(part)) counts.set(part, (counts.get(part) ?? 0) + 1);
  const mappingKey = (row: string[]) => JSON.stringify([supplierId, row]);

  async function readSource(upload: File) {
    setFile(upload);
    setImage(undefined);
    setImageUrl(undefined);
    setSource(undefined);
    setLines([]);
    setHeader(blankHeader);
    setHeaderConflicts([]);
    setMatches(undefined);
    setMatchFailed(undefined);
    setFailure(undefined);
    setWorking(true);
    try {
      const extension = upload.name.split(".").pop()?.toLowerCase();
      if (extension && ["png", "jpg", "jpeg", "webp"].includes(extension)) {
        if (upload.size > 8 * MIB) throw new Error("limit");
        const mime = await photoType(upload);
        if (!mime) throw new Error("unreadable");
        setImage(upload.slice(0, upload.size, mime));
        setSource({ format: "photo", text: "" });
      } else if (extension === "pdf") {
        if (upload.size > MIB) throw new Error("limit");
        const result = await receivingPreviewService.pdf(supplierId, upload, linkedScope);
        setSeparator("\t");
        setSource({ format: "pdf", text: result.text });
      } else if (extension === "csv" || extension === "tsv") {
        if (upload.size > MIB) throw new Error("limit");
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(await upload.arrayBuffer());
        } catch {
          throw new Error("unreadable");
        }
        setSeparator(extension === "tsv" ? "\t" : ",");
        setSource({ format: extension, text });
        if (!text.trim()) setFailure("unreadable");
      } else {
        throw new Error("format");
      }
    } catch (error) {
      setFailure(failureFor(error, "pdfRetry"));
    } finally {
      setWorking(false);
    }
  }

  async function refreshMatches() {
    setWorking(true);
    setMatchFailed(undefined);
    setMatches(undefined);
    try {
      setMatches(
        counts.size
          ? await receivingPreviewService.match(supplierId, [...counts.keys()], linkedScope)
          : {},
      );
    } catch (error) {
      setMatchFailed(failureFor(error, "matchRetry"));
    } finally {
      setWorking(false);
    }
  }

  function reviewMessages(line: Line) {
    const messages: string[] = [];
    if (!line.part.trim()) messages.push(t("receiving.missingPart"));
    else if (!lookupPart(line.part)) messages.push(t("receiving.invalidPart"));
    else {
      if ((counts.get(line.part) ?? 0) > 1) messages.push(t("receiving.duplicatePart"));
      if (matches && !Object.hasOwn(matches, line.part)) messages.push(t("receiving.unmatched"));
    }
    if (!decimalIsReadable(line.quantity, false)) messages.push(t("receiving.invalidQuantity"));
    if (!line.unit.trim()) messages.push(t("receiving.missingUnit"));
    if (line.price.trim() && !decimalIsReadable(line.price, true))
      messages.push(t("receiving.invalidPrice"));
    if (line.price.trim() && !/^[A-Z]{3}$/.test(line.currency.trim()))
      messages.push(t("receiving.invalidCurrency"));
    return messages;
  }

  const canReview =
    user &&
    selectedSupplier &&
    file &&
    failure !== "limit" &&
    failure !== "format" &&
    !!header.reference.trim() &&
    (!header.date.trim() || dateIsReadable(header.date.trim())) &&
    headerConflicts.length === 0 &&
    !sourceMismatch &&
    lines.length > 0 &&
    matches &&
    lines.every(({ part }) => counts.get(part) === 1 && Object.hasOwn(matches, part));

  if (confirmationOpen && canReview && user && selectedSupplier && file) {
    return (
      <SupplierReceiptConfirmation
        user={user}
        supplier={selectedSupplier}
        source={file}
        kind={kind}
        header={header}
        previewLines={lines}
        order={linked?.order}
        fixedSite={linked?.warehouse}
        onBack={() => setConfirmationOpen(false)}
        onClose={onClose}
      />
    );
  }

  return (
    <div>
      <PageHeader
        title={t("receiving.title")}
        description={t("receiving.readOnly")}
        actions={
          <Button variant="secondary" onClick={onClose}>
            {t("receiving.back")}
          </Button>
        }
      />
      <Card className="p-4">
        <fieldset disabled={working} aria-busy={working} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {linked ? (
              <div className="text-sm">
                <p>
                  {t("receiving.directorySupplier")} · {selectedSupplier?.name}
                </p>
                <p>
                  {t("purchaseOrders.warehouse")} · {linked.warehouse.name}
                </p>
              </div>
            ) : (
              <label className="space-y-1 text-sm">
                {t("receiving.directorySupplier")}
                <select
                  ref={supplierInput}
                  className={selectClass}
                  disabled={!directory.data?.length}
                  value={supplierId}
                  onChange={(event) => {
                    setSupplier(event.target.value);
                    setMatches(undefined);
                    setMatchFailed(undefined);
                  }}
                >
                  <option value="">{t("receiving.chooseSupplier")}</option>
                  {directory.data
                    ?.filter((supplier) => !supplier.archivedAt)
                    .map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label className="space-y-1 text-sm">
              {t("receiving.documentType")}
              <select
                className={selectClass}
                value={kind}
                onChange={(event) => setKind(event.target.value as SourceKind)}
              >
                {["delivery", "invoice", "receipt"].map((value) => (
                  <option key={value} value={value}>
                    {t(`receiving.${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {directory.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("suppliers.loadError")}{" "}
              <Button variant="secondary" onClick={() => void directory.refetch()}>
                {t("receiving.retry")}
              </Button>
            </p>
          )}
          {directory.data?.length === 0 && (
            <p role="status" className="text-sm">
              {t("receiving.noSuppliers")}
            </p>
          )}
          <label className="block space-y-1 text-sm">
            {t("receiving.file")}
            <Input
              type="file"
              accept=".csv,.tsv,.pdf,.jpg,.jpeg,.png,.webp"
              disabled={!selectedSupplier}
              aria-describedby={`${uid}-file-help`}
              onChange={(event) => {
                const upload = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (upload) void readSource(upload);
              }}
            />
          </label>
          <p id={`${uid}-file-help`} className="text-sm text-muted-foreground">
            {t("receiving.formats")}
          </p>
          {file && (
            <p className="break-all text-sm" role="status">
              {file.name}
            </p>
          )}
          {(failure || tableError) && (
            <p className="text-sm text-destructive" role="alert">
              {t(`receiving.${failure ?? tableError}`)}
            </p>
          )}
          {failure === "pdfRetry" && file && (
            <Button
              variant="secondary"
              disabled={!selectedSupplier}
              onClick={() => void readSource(file)}
            >
              {t("receiving.retry")}
            </Button>
          )}
          {imageUrl && (
            <img
              className="max-h-96 max-w-full rounded border object-contain"
              src={imageUrl}
              alt={t("receiving.documentPhoto")}
              onError={() => {
                setFailure("unreadable");
                setImage(undefined);
                setImageUrl(undefined);
              }}
            />
          )}
          {(source?.format === "photo" ||
            (file?.name.toLowerCase().endsWith(".pdf") && (failure || tableError))) && (
            <p className="text-sm text-muted-foreground">{t("receiving.manualHelp")}</p>
          )}
          {source?.format === "csv" && (
            <label className="block max-w-xs space-y-1 text-sm">
              {t("receiving.delimiter")}
              <select
                className={selectClass}
                value={separator}
                onChange={(event) => setSeparator(event.target.value)}
              >
                <option value=",">{t("receiving.comma")}</option>
                <option value=";">{t("receiving.semicolon")}</option>
              </select>
            </label>
          )}
          {table && (
            <ReceivingColumnMapping
              key={`${file?.name}:${separator}:${supplierId}`}
              records={table}
              savedMapping={(row) => profiles.current.get(mappingKey(row))}
              onApply={(row, mapping, values) => {
                profiles.current.set(mappingKey(row), mapping);
                setLines(values.lines.map((line) => ({ ...line, id: nextId.current++ })));
                setHeader((previous) => ({
                  supplier:
                    mapping.supplier === undefined ? previous.supplier : values.header.supplier,
                  reference:
                    mapping.reference === undefined ? previous.reference : values.header.reference,
                  date: mapping.date === undefined ? previous.date : values.header.date,
                }));
                setHeaderConflicts(values.conflicts);
                setMatches(undefined);
                setMatchFailed(undefined);
              }}
            />
          )}
          <section aria-label={t("receiving.detailHeading")} className="space-y-2">
            <h2 className="font-semibold">{t("receiving.detailHeading")}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              {headerFields.map((field) => (
                <label key={field} className="space-y-1 text-sm">
                  {t(`receiving.${field}`)}
                  <Input
                    maxLength={MAX_CELL}
                    placeholder={field === "date" ? t("receiving.datePlaceholder") : undefined}
                    value={header[field]}
                    onChange={(event) => {
                      setHeader({ ...header, [field]: event.target.value });
                      setHeaderConflicts((current) => current.filter((item) => item !== field));
                    }}
                  />
                </label>
              ))}
            </div>
            {headerConflicts.length > 0 && (
              <p role="status" className="text-sm text-warning">
                {t("receiving.ambiguousDetails", {
                  fields: headerConflicts.map((field) => t(`receiving.${field}`)).join(", "),
                })}
              </p>
            )}
            {sourceMismatch && (
              <p role="status" className="text-sm text-warning">
                {t("receiving.supplierMismatch")}
              </p>
            )}
            {!header.reference.trim() && (
              <p className="text-sm text-muted-foreground">{t("receiving.missingReference")}</p>
            )}
            {!dateIsReadable(header.date) && (
              <p className="text-sm text-muted-foreground">{t("receiving.invalidDate")}</p>
            )}
          </section>
          <section aria-label={t("receiving.lines")} className="space-y-3">
            <h2 className="font-semibold">{t("receiving.lines")}</h2>
            {lines.map((line, index) => {
              const product =
                matches && Object.hasOwn(matches, line.part) ? matches[line.part] : undefined;
              const messages = reviewMessages(line);
              return (
                <fieldset key={line.id} className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-sm">
                    {t("receiving.line", { index: index + 1 })}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    {lineFields.map((field) => (
                      <label key={field} className="space-y-1 text-sm">
                        {t(`receiving.${field}`)}
                        <Input
                          maxLength={MAX_CELL}
                          value={line[field]}
                          onChange={(event) => {
                            const value = event.target.value;
                            setLines((current) =>
                              current.map((item) =>
                                item.id === line.id ? { ...item, [field]: value } : item,
                              ),
                            );
                            if (field === "part") setMatches(undefined);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {product && (
                    <p className="break-all text-sm text-success">
                      {t("receiving.matched", { product })}
                    </p>
                  )}
                  {messages.length > 0 && (
                    <ul className="list-inside list-disc text-sm text-warning">
                      {messages.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setLines((current) => current.filter((item) => item.id !== line.id))
                    }
                  >
                    {t("receiving.removeLine", { index: index + 1 })}
                  </Button>
                </fieldset>
              );
            })}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={lines.length >= MAX_LINES}
                onClick={() => {
                  const line = blankLine(nextId.current++);
                  setLines((current) => [...current, line]);
                }}
              >
                {t("receiving.addLine")}
              </Button>
              <Button
                disabled={
                  !selectedSupplier ||
                  !lines.length ||
                  sourceMismatch ||
                  headerConflicts.includes("supplier")
                }
                onClick={() => void refreshMatches()}
              >
                {t("receiving.checkMatches")}
              </Button>
            </div>
            {matchFailed && (
              <p role="alert" className="text-sm text-destructive">
                {t(`receiving.${matchFailed}`)}
              </p>
            )}
            {matches && (
              <p role="status" className="text-sm text-muted-foreground">
                {t("receiving.reviewed")}
              </p>
            )}
            {matches && (
              <Button disabled={!canReview} onClick={() => setConfirmationOpen(true)}>
                {t("receipts.reviewActual")}
              </Button>
            )}
          </section>
        </fieldset>
        {working && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            {t("receiving.working")}
          </p>
        )}
      </Card>
    </div>
  );
}
