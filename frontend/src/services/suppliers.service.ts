import { apiGet, apiPatch, apiPost } from "./api";

export type SupplierDetails = {
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  paymentTerms: string | null;
};

export type Supplier = SupplierDetails & { id: string; archivedAt: string | null };

export const suppliersService = {
  search(search: string, includeArchived: boolean) {
    const params = new URLSearchParams({ search, includeArchived: String(includeArchived) });
    return apiGet<Supplier[]>(`/suppliers?${params}`);
  },
  save(details: SupplierDetails, id?: string) {
    return id
      ? apiPatch<Supplier>(`/suppliers/${id}`, details)
      : apiPost<Supplier>("/suppliers", details);
  },
  archive(id: string) {
    return apiPost<Supplier>(`/suppliers/${id}/archive`);
  },
};
