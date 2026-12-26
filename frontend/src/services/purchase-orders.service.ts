import type { ProductUnits, User } from "@/types";
import { apiGet } from "./api";
import { patchOnce, postOnce } from "./posting";

export type OrderStatus = "DRAFT" | "ORDERED" | "CLOSED" | "CANCELLED";
export type OrderTransition = Exclude<OrderStatus, "DRAFT">;

type ProductReference = Pick<ProductUnits, "baseUnit" | "quantityPrecision"> & {
  productId: string;
  productName: string;
  sku: string;
  partNumber: string;
};

export type Suggestion = ProductReference & {
  supplierId: string;
  supplierName: string;
  threshold: number;
  onHandQty: number;
  outstandingQty: number;
  suggestedQty: number;
};

export type OrderSummary = {
  id: string;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  status: OrderStatus;
  version: number;
  createdAt: string;
  orderedAt: string | null;
};

export type OrderLine = ProductReference & {
  id: string;
  requestedQty: number;
  orderedQty: number;
  receivedQty: number;
  remainingQty: number;
};

export type PurchaseOrder = {
  order: OrderSummary;
  lines: OrderLine[];
  history: { status: OrderStatus; actorId: string; eventAt: string }[];
};

type LineInput = {
  productId: string;
  partNumber: string;
  quantity: number;
};

type Page<T> = { content: T[]; page: number; size: number; total: number };

function endpoint(warehouseId: string, path = "", page?: number) {
  const query = new URLSearchParams({ warehouseId });
  if (page !== undefined) query.set("page", String(page));
  return `/purchase-orders${path}?${query}`;
}

export const purchaseOrdersService = {
  suggestions: (warehouse: string, page: number) =>
    apiGet<Page<Suggestion>>(endpoint(warehouse, "/suggestions", page)),
  list: (warehouse: string, page: number) =>
    apiGet<Page<OrderSummary>>(endpoint(warehouse, "", page)),
  detail: (warehouse: string, id: string) => apiGet<PurchaseOrder>(endpoint(warehouse, `/${id}`)),
  create: (warehouse: string, supplierId: string, lines: LineInput[], user: User) =>
    postOnce<PurchaseOrder>(endpoint(warehouse), { supplierId, lines }, user),
  edit: (order: OrderSummary, lines: LineInput[], user: User) =>
    patchOnce<PurchaseOrder>(
      endpoint(order.warehouseId, `/${order.id}`),
      { version: order.version, lines },
      user,
    ),
  transition: (order: OrderSummary, status: OrderTransition, user: User) =>
    postOnce<PurchaseOrder>(
      endpoint(order.warehouseId, `/${order.id}/status`),
      { version: order.version, status },
      user,
    ),
};
