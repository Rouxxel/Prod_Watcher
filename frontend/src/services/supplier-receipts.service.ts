import type { ProductUnits, User } from "@/types";
import { apiGet, apiGetBlob, apiPost } from "./api";
import { postOnce } from "./posting";

export type SourceKind = "delivery" | "invoice" | "receipt";

export type ReceiptSummary = {
  id: string;
  warehouseId: string;
  supplierId: string;
  supplierName: string;
  orderId: string | null;
  actorId: string;
  documentKind: Uppercase<SourceKind>;
  documentReference: string;
  documentDate: string | null;
  sourceName: string;
  confirmedAt: string;
};

export type ProductMatch = Pick<ProductUnits, "baseUnit" | "quantityPrecision"> & {
  productId: string;
  productName: string;
  partNumber: string;
};

export type Receipt = {
  receipt: ReceiptSummary;
  lines: (Omit<ProductMatch, "quantityPrecision"> & {
    confirmedQty: number;
    orderLineId: string | null;
    movementId: string;
    unitCost?: string | null;
    costCurrency?: string | null;
    lotCode?: string | null;
    expiryDate?: string | null;
  })[];
};

type Confirmation = {
  supplierId: string;
  orderId?: string;
  documentKind: Uppercase<SourceKind>;
  documentReference: string;
  documentDate?: string;
  lines: {
    productId: string;
    partNumber: string;
    orderLineId?: string;
    quantity: number;
    unitCost?: string;
    costCurrency?: string;
    lotCode?: string;
    expiryDate?: string;
  }[];
};

function endpoint(warehouseId: string, path = "", query = new URLSearchParams()) {
  query.set("warehouseId", warehouseId);
  return `/supplier-receipts${path}?${query}`;
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
    reader.readAsDataURL(file);
  });
}

export const supplierReceiptsService = {
  list: (warehouse: string, page: number) =>
    apiGet<{ content: ReceiptSummary[]; hasNext: boolean }>(
      endpoint(warehouse, "", new URLSearchParams({ page: String(page) })),
    ),
  detail: (warehouse: string, id: string) => apiGet<Receipt>(endpoint(warehouse, `/${id}`)),
  matches: (warehouse: string, supplierId: string, partNumbers: string[]) =>
    apiPost<ProductMatch[]>(endpoint(warehouse, "/matches", new URLSearchParams({ supplierId })), {
      partNumbers,
    }),
  async confirm(warehouse: string, input: Confirmation, file: File, user: User) {
    const sourceBytes = await encodeFile(file);
    return postOnce<Receipt>(
      endpoint(warehouse),
      { ...input, sourceName: file.name, sourceBytes },
      user,
    );
  },
  async download({ warehouseId, id, sourceName }: ReceiptSummary) {
    const blob = await apiGetBlob(
      endpoint(warehouseId, `/${id}/source`),
      "application/octet-stream",
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = sourceName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
