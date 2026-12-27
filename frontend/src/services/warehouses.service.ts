import type {
  Warehouse,
  WarehouseAddress,
  WarehouseAddressOutcome,
  WarehouseCountry,
  WarehouseInput,
} from "@/types";
import { apiDelete, apiGet, apiPatch, apiPost, isApiError } from "./api";

export const warehousesService = {
  async countries(): Promise<WarehouseCountry[]> {
    return apiGet<WarehouseCountry[]>("/warehouses/countries");
  },
  async checkAddress(address: WarehouseAddress, id?: string) {
    const query = id ? `?warehouseId=${encodeURIComponent(id)}` : "";
    return apiPost<{ outcome: WarehouseAddressOutcome }>(
      `/warehouses/address-check${query}`,
      address,
    );
  },
  async approveAddressReview(id: string, address: WarehouseAddress): Promise<Warehouse> {
    return apiPost<Warehouse>(`/warehouses/${id}/address-review/approve`, address);
  },

  async list(fresh = false): Promise<Warehouse[]> {
    return apiGet<Warehouse[]>(fresh ? "/warehouses?fresh=true" : "/warehouses");
  },

  async initializeFirst(input: WarehouseInput): Promise<Warehouse> {
    return apiPost<Warehouse>("/warehouses/first", input);
  },

  async get(id: string): Promise<Warehouse | undefined> {
    try {
      return await apiGet<Warehouse>(`/warehouses/${id}`);
    } catch (err) {
      if (isApiError(err) && err.status === 404) return undefined;
      throw err;
    }
  },

  async create(input: WarehouseInput): Promise<Warehouse> {
    return apiPost<Warehouse>("/warehouses", input);
  },

  async update(id: string, input: WarehouseInput): Promise<Warehouse> {
    return apiPatch<Warehouse>(`/warehouses/${id}`, input);
  },

  async remove(id: string): Promise<void> {
    await apiDelete(`/warehouses/${id}`);
  },
};
