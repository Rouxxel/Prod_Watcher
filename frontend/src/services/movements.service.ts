import type { ProductUnits, StockMovement, StockMovementInput } from "@/types";
import { apiGet, apiPost } from "./api";
import { postOnce } from "./posting";

export interface PhysicalCount {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  baseUnit: ProductUnits["baseUnit"];
  quantityPrecision: number;
  warehouseName: string;
  startedBy: string;
  startedByName: string | null;
  startedAt: string;
  baselineQuantity: number;
  baselineCutoff: number;
  finishedBy: string | null;
  finishedByName: string | null;
  finishedAt: string | null;
  countedQuantity: number | null;
  expectedQuantity: number | null;
  reason: string | null;
  adjustmentId: string | null;
}
export interface CountDetail {
  count: PhysicalCount;
  review: { quantity: number; cutoff: number };
}
interface CountActivity {
  movementId: string;
  type: StockMovement["type"];
  change: number;
  createdAt: string;
  userId: string;
  userName: string | null;
}
interface CountPage<T> {
  content: T[];
  total: number;
  size: number;
}

export const countService = {
  list: (page: number) => apiGet<CountPage<PhysicalCount>>(`/stock-counts?page=${page}`),
  start: (productId: string, warehouseId: string) =>
    apiPost<CountDetail>("/stock-counts", { productId, warehouseId }),
  get: (id: string) => apiGet<CountDetail>(`/stock-counts/${id}`),
  activity: (id: string, page: number) =>
    apiGet<CountPage<CountActivity>>(`/stock-counts/${id}/movements?page=${page}`),
  finish: (id: string, reviewedCutoff: number, countedQuantity: number, reason: string) =>
    apiPost<CountDetail>(`/stock-counts/${id}/finalize`, {
      reviewedCutoff,
      countedQuantity,
      reason,
    }),
};

export const movementsService = {
  async list(): Promise<StockMovement[]> {
    const rows = await apiGet<StockMovement[]>("/stock-movements");
    return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  },

  async create(
    input: StockMovementInput,
    operator: { id: string; ecosystemId?: string | null },
  ): Promise<StockMovement> {
    return postOnce<StockMovement>("/stock-movements", input, operator);
  },
};

export interface Shipment {
  id: string;
  productId: string;
  productName: string;
  fromWarehouseId: string;
  fromWarehouseName: string;
  toWarehouseId: string;
  toWarehouseName: string;
  dispatchedQty: number;
  receivedQty: number;
  lostQty: number;
  inTransitQty: number;
  dispatchedAt: string;
}

export interface ShipmentDetail {
  shipment: Shipment;
  events: {
    id: string;
    type: "DISPATCH" | "RECEIPT" | "LOSS";
    qty: number;
    reason: string | null;
    actorId: string;
    createdAt: string;
    movementId: string | null;
  }[];
}

export type DispatchInput = {
  productId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  qty: number;
  reason: string | null;
};

type Operator = { id: string; ecosystemId?: string | null };

export const shipmentService = {
  list: () => apiGet<Shipment[]>("/shipments"),
  get: (id: string) => apiGet<ShipmentDetail>(`/shipments/${id}`),
  destinations: (from: string) =>
    apiGet<{ id: string; name: string }[]>(
      `/shipments/destinations?fromWarehouseId=${encodeURIComponent(from)}`,
    ),
  dispatch: (input: DispatchInput, operator: Operator) =>
    postOnce<ShipmentDetail>("/shipments", input, operator),
  resolve: (
    id: string,
    operation: "receipts" | "losses",
    qty: number,
    reason: string | null,
    operator: Operator,
  ) => postOnce<ShipmentDetail>(`/shipments/${id}/${operation}`, { qty, reason }, operator),
};
