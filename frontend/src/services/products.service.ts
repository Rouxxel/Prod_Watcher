import type { Product, ProductInput } from "@/types";
import { apiDelete, apiGet, apiPatch, apiPost, isApiError } from "./api";

function toProductPayload(input: ProductInput) {
  const { stock: _stock, ...body } = input;
  return body;
}

export interface CatalogSearch {
  search?: string;
  category?: string;
  warehouseId?: string;
  lowStock?: boolean;
  sort?: "NAME" | "SKU";
  page: number;
  size: number;
}

interface CatalogPage {
  content: Product[];
  page: number;
  size: number;
  total: number;
}

export const productsService = {
  stockSummary() {
    return apiGet<{ currency: string; value: number; lowStock: number }[]>(
      "/products/stock-summary",
    );
  },

  categories() {
    return apiGet<string[]>("/products/categories");
  },

  search({ search, category, warehouseId, lowStock, sort, page, size }: CatalogSearch) {
    const query = new URLSearchParams({ page: String(page), size: String(size) });
    if (search) query.set("search", search);
    if (category) query.set("category", category);
    if (warehouseId) query.set("warehouseId", warehouseId);
    if (lowStock) query.set("lowStock", "true");
    if (sort) query.set("sort", sort);
    return apiGet<CatalogPage>(`/products/search?${query}`);
  },

  async list(warehouseId?: string): Promise<Product[]> {
    const query = warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : "";
    return apiGet<Product[]>(`/products${query}`);
  },

  async byBarcode(barcode: string, warehouseId?: string) {
    const query = new URLSearchParams({ barcode });
    if (warehouseId) query.set("warehouseId", warehouseId);
    return apiGet<{ product: Product; kind: "BASE" | "CASE"; baseUnitsPerScan: number }>(
      `/products/by-barcode?${query}`,
    );
  },

  async get(id: string): Promise<Product | undefined> {
    try {
      return await apiGet<Product>(`/products/${id}`);
    } catch (err) {
      if (isApiError(err) && err.status === 404) return undefined;
      throw err;
    }
  },

  async create(input: ProductInput): Promise<Product> {
    return apiPost<Product>("/products", toProductPayload(input));
  },

  async update(id: string, input: ProductInput): Promise<Product> {
    return apiPatch<Product>(`/products/${id}`, toProductPayload(input));
  },

  async remove(id: string): Promise<void> {
    await apiDelete(`/products/${id}`);
  },
};
