import type { ProductUnits } from "@/types";
import { apiGet, apiGetBlob } from "./api";

export interface ReportFilter {
  cutoff?: string;
  businessDay?: string;
  warehouseId?: string;
  productId?: string;
  page?: number;
  size?: number;
}

export type PdfSection = "full" | "products" | "warehouses" | "stock-movements" | "inventory-audit";

type BaseUnit = ProductUnits["baseUnit"];
interface ReportQuantities {
  baseUnit: BaseUnit;
  opening: string;
  movement: string;
  closing: string;
  inTransit: string;
}

export interface ReportRow extends ReportQuantities {
  productId: string;
  sku: string;
  productName: string;
  warehouseId: string;
  warehouseName: string;
}

export interface ReportMovement {
  id: string;
  warehouseId: string;
  kind: "IN" | "OUT" | "TRANSFER" | "ADJUSTMENT" | "DISPATCH" | "RECEIPT" | "LOSS";
  occurredAt: string;
  onHandDelta: string;
  inTransitDelta: string;
}

interface ReportPage<T> {
  cutoff: string;
  businessDay: string;
  businessTimeZone: string;
  asOf: string;
  items: T[];
  page: number;
  size: number;
  total: number;
}

interface ReportSummary extends ReportPage<ReportRow> {
  totals: ReportQuantities[];
}

function reportPath(
  segment: string,
  filter: ReportFilter & { language?: "en" | "es"; section?: PdfSection },
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined) query.set(key, String(value));
  }
  return `/stock-movements/report${segment}?${query}`;
}

export const inventoryReportService = {
  list: (filter: ReportFilter) => apiGet<ReportSummary>(reportPath("", filter)),
  movements: (filter: ReportFilter) =>
    apiGet<ReportPage<ReportMovement>>(reportPath("/movements", filter)),
  download: (filter: ReportFilter) => apiGetBlob(reportPath("/export.csv", filter)),
  downloadWorkbook: (filter: ReportFilter, language: "en" | "es") =>
    apiGetBlob(
      reportPath("/export.xlsx", { ...filter, language }),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
  downloadPdf: (filter: ReportFilter, language: "en" | "es", section: PdfSection) =>
    apiGetBlob(reportPath("/export.pdf", { ...filter, language, section }), "application/pdf"),
};
