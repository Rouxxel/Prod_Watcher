import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { auditService, type AuditFilters } from "@/services/audit.service";
import { movementsService } from "@/services/movements.service";
import { productsService, type CatalogSearch } from "@/services/products.service";
import { transactionsService } from "@/services/transactions.service";
import { usersService } from "@/services/users.service";
import { warehousesService } from "@/services/warehouses.service";
import type {
  ProductInput,
  Role,
  StockMovementInput,
  UserProvisionInput,
  UserUpdateInput,
  WarehouseAddress,
  WarehouseInput,
} from "@/types";

function useScopedQuery<T>(
  name: string,
  load: () => Promise<T>,
  variant?: string | boolean | CatalogSearch | AuditFilters,
  enabled = true,
) {
  const { user } = useCurrentUser();
  return useQuery({
    queryKey: [name, user?.id, user?.ecosystemId, user?.role, variant],
    queryFn: load,
    enabled: Boolean(user) && enabled,
  });
}

export const useProducts = (warehouseId?: string) =>
  useScopedQuery("products", () => productsService.list(warehouseId), warehouseId ?? "all");

export const useCatalog = (filter: CatalogSearch, enabled = true) =>
  useScopedQuery("products", () => productsService.search(filter), filter, enabled);

export const useProductDetails = (id?: string) =>
  useScopedQuery("products", async () => (await productsService.get(id ?? "")) ?? null, id, !!id);

export const useStockSummary = () =>
  useScopedQuery("products", productsService.stockSummary, "stock-summary");

export const useProductCategories = (enabled: boolean) =>
  useScopedQuery("products", productsService.categories, "categories", enabled);

export const useWarehouses = (fresh = false) =>
  useScopedQuery("warehouses", () => warehousesService.list(fresh), fresh);

export const useMovements = () => useScopedQuery("movements", () => movementsService.list());
export const useAudit = (filters: AuditFilters = {}, enabled = true) =>
  useScopedQuery("audit", () => auditService.list(filters), filters, enabled);
export const useTransactions = () =>
  useScopedQuery("transactions", () => transactionsService.list());
export const useUsers = () => useScopedQuery("users", () => usersService.list());

export const useCreateProduct = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProductInput) => productsService.create(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }),
  });
};

export const useUpdateProduct = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProductInput }) =>
      productsService.update(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }),
  });
};

export const useDeleteProduct = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => productsService.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }),
  });
};

export const useCreateWarehouse = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ input, first }: { input: WarehouseInput; first: boolean }) =>
      first ? warehousesService.initializeFirst(input) : warehousesService.create(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["warehouses"] }),
  });
};

export const useUpdateWarehouse = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: WarehouseInput }) =>
      warehousesService.update(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["warehouses"] }),
  });
};

export const useApproveWarehouseAddress = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, address }: { id: string; address: WarehouseAddress }) =>
      warehousesService.approveAddressReview(id, address),
    onSettled: () => qc.invalidateQueries({ queryKey: ["warehouses"] }),
  });
};

export const useDeleteWarehouse = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => warehousesService.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["warehouses"] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
  });
};

export const useCreateMovement = () => {
  const { user } = useCurrentUser();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StockMovementInput) => {
      if (!user) throw new Error("Sign in required");
      return movementsService.create(input, user);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["movements"] });
      qc.invalidateQueries({ queryKey: ["audit"] });
    },
  });
};

export const useProvisionUser = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UserProvisionInput) => usersService.provision(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const useUpdateUser = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UserUpdateInput }) =>
      usersService.update(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const usePromoteAdmin = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => usersService.promoteAdmin(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const useStepDownAdmin = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (role: Role) => usersService.stepDownAdmin(role),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const useResetPassword = () => {
  return useMutation({
    mutationFn: ({ id, newPassword }: { id: string; newPassword: string }) =>
      usersService.resetPassword(id, newPassword),
  });
};

export const useDeactivateUser = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => usersService.deactivate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const useReactivateUser = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => usersService.reactivate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};

export const useDeleteUser = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => usersService.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
};
