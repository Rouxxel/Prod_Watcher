import { apiGet, apiPost } from "./api";
export const columns = ["sku", "barcode", "warehouseId", "unit", "quantity"] as const;
export type Column = (typeof columns)[number];
export type Sheet = { sheet: string; columns: Partial<Record<Column, string>> };
export interface PreviewRow {
  rowNumber: number;
  sku: string;
  barcode: string;
  warehouse: string;
  quantity: string;
  unit: string;
  resolvedSku: string | null;
  warehouseName: string | null;
  baseQuantity: number | null;
  baseUnit: string | null;
  errors: string[];
}
export interface OpeningPreview {
  previewId: string;
  valid: boolean;
  rows: PreviewRow[];
}
export interface OpeningReceipt {
  importKey: string;
  previewId: string;
  postedRows: number;
}
export const openingStock = {
  preview: (source: Sheet) => apiPost<OpeningPreview>("/opening-imports/preview", source),
  apply: (importKey: string, previewId: string, source: Sheet) =>
    apiPost<OpeningReceipt>("/opening-imports/apply", { importKey, previewId, source }),
  receipt: (key: string) => apiGet<OpeningReceipt>("/opening-imports/" + encodeURIComponent(key)),
};
