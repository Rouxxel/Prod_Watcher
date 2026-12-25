export type Role = "admin" | "warehouse_worker" | "warehouse_manager" | "inspector" | "cashier";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  /** Tenant scope — from GET /users/me and auth login responses */
  ecosystemId?: string;
  ecosystemName?: string;
  language?: "en" | "es" | null;
}

export interface Warehouse {
  id: string;
  name: string;
  location: string;
}

export interface ProductUnits {
  baseUnit: "PIECE" | "KG" | "L";
  quantityPrecision: number;
  unitsPerCase?: number | null;
  baseBarcode?: string | null;
  caseBarcode?: string | null;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  price: number;
  priceCurrency?: string;
  /** On-hand stock in the SKU's base unit. */
  stock: number;
  stockByWarehouse?: Record<string, number>;
  warehouseId: string | null;
  lowStockThreshold: number;
  images: string[];
  units?: ProductUnits;
}

export type ProductInput = Omit<Product, "id" | "warehouseId" | "stockByWarehouse"> & {
  warehouseId: string;
};

export type StockMovementType = "IN" | "OUT" | "TRANSFER" | "ADJUSTMENT";

export interface StockMovement {
  id: string;
  type: StockMovementType;
  productId: string;
  /** Quantity in the SKU's base unit. */
  qty: number;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  provider?: string;
  recipient?: string;
  userId: string;
  timestamp: string;
  note?: string;
  /** Present on API list/detail responses */
  productName?: string;
  userName?: string;
}

export interface StockMovementInput {
  type: StockMovementType;
  productId: string;
  /** Quantity in the SKU's base unit. */
  qty: number;
  fromWarehouseId?: string | null;
  toWarehouseId?: string | null;
  provider?: string | null;
  recipient?: string | null;
  note?: string | null;
}

export type WarehouseInput = Omit<Warehouse, "id">;

export interface UserProvisionInput {
  name: string;
  email: string;
  password: string;
  role: Role;
  active: boolean;
}

export interface UserUpdateInput {
  role?: Role;
  active?: boolean;
}

export interface AuditEntry {
  id: string;
  userId?: string | null;
  userName?: string | null;
  action: string;
  entity: string;
  entityId: string;
  entityLabel?: string | null;
  timestamp: string;
  details?: string | null;
}

export interface CartItem {
  productId: string;
  name: string;
  sku: string;
  /** Quantity in the SKU's base unit. */
  qty: number;
  unitPrice: number;
  priceCurrency?: string;
  warehouseId: string;
  warehouseName?: string;
  /** Present while building a cart in the cashier UI. */
  maxStock?: number;
}

export function cartLineKey(productId: string, warehouseId: string) {
  return `${productId}:${warehouseId}`;
}

export type TransactionStatus = "completed" | "refunded" | "void";

export interface Transaction {
  currency?: string | null;
  id: string;
  items: CartItem[];
  subtotal: number;
  tax: number;
  total: number;
  cashierId: string;
  cashierName?: string;
  status: TransactionStatus;
  timestamp: string;
}

export interface TransactionCreateInput {
  currency?: string;
  items: CartItem[];
  subtotal: number;
  tax: number;
  total: number;
}

export type BusinessModePreference = "auto" | "single" | "multi";

export type BusinessCountry = "DE" | "VE";

export interface MonetaryCurrency {
  code: string;
  minorUnits: number;
}

export interface WorkspaceSettings {
  businessCountry: BusinessCountry | null;
  baseCurrency: string | null;
  businessTimeZone: string | null;
  salesEnabled: boolean;
  businessName: string;
  contactEmail: string;
  taxRate: number;
  taxLabel: string;
  receiptFooter: string | null;
  receiptLogoUrl: string | null;
  businessMode: BusinessModePreference;
  updatedAt: string;
}

export type WorkspaceSettingsUpdate = Partial<
  Pick<
    WorkspaceSettings,
    | "businessCountry"
    | "baseCurrency"
    | "businessTimeZone"
    | "salesEnabled"
    | "businessName"
    | "contactEmail"
    | "taxRate"
    | "taxLabel"
    | "receiptFooter"
    | "receiptLogoUrl"
    | "businessMode"
  >
>;
