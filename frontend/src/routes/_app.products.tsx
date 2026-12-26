import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus, Search, Pencil, Trash2, Package } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { EmptyState } from "@/components/common/EmptyState";
import { OpeningStockDialog } from "@/components/products/OpeningStockDialog";
import { ProductFormDialog } from "@/components/products/ProductFormDialog";
import { ProductImageCarousel } from "@/components/products/ProductImageCarousel";
import { SupplierPartMatches } from "@/components/products/SupplierPartMatches";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useBusinessMode } from "@/hooks/use-business-mode";
import {
  useCatalog,
  useWarehouses,
  useCreateProduct,
  useUpdateProduct,
  useDeleteProduct,
} from "@/hooks/queries";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canMutateInventory } from "@/lib/role-access";
import { currency } from "@/lib/format";
import type { Product, ProductInput } from "@/types";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_app/products")({
  component: ProductsPage,
});

function ProductsPage() {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const registry = useCurrencies();
  const { settings } = useSettingsContext();
  const warehouses = useWarehouses();
  const readOnly = !user || !canMutateInventory(user.role) || !warehouses.data?.length;
  const [warehouseFilter, setWarehouseFilter] = useState("all");
  const createMut = useCreateProduct();
  const updateMut = useUpdateProduct();
  const deleteMut = useDeleteProduct();
  const { isSingleLocation, setDetectedWarehouseCount } = useBusinessMode();

  useEffect(() => {
    if (warehouses.data) setDetectedWarehouseCount(warehouses.data.length);
  }, [warehouses.data, setDetectedWarehouseCount]);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [stockLevel, setStockLevel] = useState("all");
  const [sort, setSort] = useState<"NAME" | "SKU">("NAME");
  const [paging, setPaging] = useState({ search: "", category: "", page: 0 });
  const warehouseId = !isSingleLocation && warehouseFilter !== "all" ? warehouseFilter : undefined;
  const products = useCatalog({
    ...paging,
    warehouseId,
    lowStock: stockLevel === "low",
    sort,
    size: 50,
  });

  useEffect(() => {
    const search = query.trim();
    const categoryFilter = category.trim();
    if (search === paging.search && categoryFilter === paging.category) return;
    const timer = window.setTimeout(() => {
      setPaging({ search, category: categoryFilter, page: 0 });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, category, paging.search, paging.category]);

  const resetPage = () => setPaging((current) => ({ ...current, page: 0 }));
  const rows = products.data?.content ?? [];
  const pageCount = Math.max(1, Math.ceil((products.data?.total ?? 0) / 50));
  const inputPending = query.trim() !== paging.search || category.trim() !== paging.category;
  const hasFilter = !!(paging.search || paging.category || warehouseId || stockLevel !== "all");

  useEffect(() => {
    if (products.data && paging.page >= pageCount) {
      setPaging((current) => ({ ...current, page: pageCount - 1 }));
    }
  }, [products.data, paging.page, pageCount]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [toDelete, setToDelete] = useState<Product | null>(null);

  const handleSubmit = (input: ProductInput) => {
    if (editing) {
      updateMut.mutate(
        { id: editing.id, input },
        {
          onSuccess: () => {
            toast.success(t("stock.products.updated"));
            setDialogOpen(false);
            setEditing(null);
          },
        },
      );
    } else {
      createMut.mutate(input, {
        onSuccess: (product) => {
          toast.success(t("stock.products.created", { sku: product.sku }));
          setDialogOpen(false);
        },
      });
    }
  };

  const warehouseName = (id: string | null) =>
    warehouses.data?.find((w) => w.id === id)?.name ?? "—";

  const stockBadge = (p: Product) => {
    if (p.stock === 0)
      return (
        <Badge
          variant="outline"
          className="bg-destructive/15 text-destructive border-destructive/30"
        >
          {t("stock.level.out")}
        </Badge>
      );
    if (p.stock <= p.lowStockThreshold)
      return (
        <Badge variant="outline" className="bg-warning/15 text-warning border-warning/30">
          {t("stock.level.low")}
        </Badge>
      );
    return (
      <Badge variant="outline" className="bg-success/15 text-success border-success/30">
        {t("stock.level.ok")}
      </Badge>
    );
  };

  return (
    <div>
      <PageHeader
        title={t("stock.products.title")}
        description={readOnly ? t("stock.products.readOnly") : t("stock.products.description")}
        actions={
          !readOnly ? (
            <div className="flex flex-wrap gap-2">
              {user && ["admin", "warehouse_manager", "warehouse_worker"].includes(user.role) && (
                <OpeningStockDialog
                  key={user.id + ":" + user.ecosystemId}
                  user={user}
                  warehouses={warehouses.data ?? []}
                />
              )}
              <Button
                disabled={!settings}
                onClick={() => {
                  setEditing(null);
                  setDialogOpen(true);
                }}
              >
                <Plus className="mr-2 h-4 w-4" /> {t("stock.products.add")}
              </Button>
            </div>
          ) : undefined
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={t("stock.products.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <Input
            aria-label={t("stock.category")}
            placeholder={t("stock.catalog.category")}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-[180px]"
          />
          {!isSingleLocation && (
            <Select
              value={warehouseFilter}
              onValueChange={(value) => {
                setWarehouseFilter(value);
                resetPage();
              }}
            >
              <SelectTrigger aria-label={t("stock.warehouse")} className="w-[180px]">
                <SelectValue placeholder={t("stock.warehouse")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("stock.warehouses.all")}</SelectItem>
                {warehouses.data?.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={stockLevel}
            onValueChange={(value) => {
              setStockLevel(value);
              resetPage();
            }}
          >
            <SelectTrigger aria-label={t("stock.level.label")} className="w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("stock.level.all")}</SelectItem>
              <SelectItem value="low">{t("stock.catalog.low")}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={sort}
            onValueChange={(value) => {
              setSort(value === "SKU" ? "SKU" : "NAME");
              resetPage();
            }}
          >
            <SelectTrigger aria-label={t("stock.catalog.sort")} className="w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NAME">{t("stock.name")}</SelectItem>
              <SelectItem value="SKU">{t("stock.sku")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {products.isLoading || inputPending ? (
          <TableSkeleton rows={8} cols={6} />
        ) : products.isError ? (
          <div role="alert" className="space-y-2">
            <p>{t("stock.catalog.error")}</p>
            <Button variant="outline" onClick={() => products.refetch()}>
              {t("stock.catalog.retry")}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Package}
            title={
              !hasFilter && paging.page === 0
                ? t("stock.products.noneYet")
                : t("stock.products.noneFound")
            }
            description={
              !hasFilter && paging.page === 0
                ? t("stock.products.start")
                : t("stock.products.adjustFilters")
            }
            action={
              !readOnly ? (
                <Button
                  onClick={() => {
                    setEditing(null);
                    setDialogOpen(true);
                  }}
                >
                  <Plus className="mr-2 h-4 w-4" /> {t("stock.products.add")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-hidden rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[88px]">{t("stock.photos")}</TableHead>
                  <TableHead>{t("stock.name")}</TableHead>
                  <TableHead>{t("stock.sku")}</TableHead>
                  <TableHead>{t("stock.category")}</TableHead>
                  <TableHead className="text-right">{t("stock.unitPrice")}</TableHead>
                  <TableHead className="text-right">{t("stock.stock")}</TableHead>
                  <TableHead>{t("stock.status")}</TableHead>
                  {!isSingleLocation && <TableHead>{t("stock.warehouse")}</TableHead>}
                  {!readOnly && <TableHead className="w-[100px]" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <ProductImageCarousel
                        images={p.images}
                        alt={p.name}
                        className="h-16 w-16"
                        aspect=""
                        showCounter={false}
                      />
                    </TableCell>
                    <TableCell className="font-medium">
                      {p.name}
                      <SupplierPartMatches product={p} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{p.sku}</TableCell>
                    <TableCell>{p.category}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {currency(
                        p.price,
                        language,
                        p.priceCurrency ?? "USD",
                        registry.data?.find((c) => c.code === (p.priceCurrency ?? "USD"))
                          ?.minorUnits,
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.stock}</TableCell>
                    <TableCell>{stockBadge(p)}</TableCell>
                    {!isSingleLocation && (
                      <TableCell className="text-muted-foreground">
                        {!warehouseId && user?.role !== "admin"
                          ? t("stock.warehouses.all")
                          : warehouseName(warehouseId ?? p.warehouseId)}
                      </TableCell>
                    )}
                    {!readOnly && (
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={!p.warehouseId}
                            aria-label={t("stock.actions.editNamed", { name: p.name })}
                            onClick={() => {
                              setEditing(p);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={user?.role !== "admin"}
                            aria-label={t("stock.actions.deleteNamed", { name: p.name })}
                            onClick={() => setToDelete(p)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {products.data && !inputPending && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted-foreground">
              {t("stock.catalog.page", {
                page: Math.min(paging.page + 1, pageCount),
                pages: pageCount,
                count: products.data.total,
              })}
            </p>
            {pageCount > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={paging.page === 0 || products.isFetching}
                  onClick={() => setPaging({ ...paging, page: paging.page - 1 })}
                >
                  {t("common.previous")}
                </Button>
                <Button
                  variant="outline"
                  disabled={paging.page + 1 >= pageCount || products.isFetching}
                  onClick={() => setPaging({ ...paging, page: paging.page + 1 })}
                >
                  {t("common.next")}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {!readOnly && (
        <>
          {dialogOpen && (
            <ProductFormDialog
              open={dialogOpen}
              onOpenChange={(o) => {
                setDialogOpen(o);
                if (!o) setEditing(null);
              }}
              initial={editing}
              warehouses={warehouses.data ?? []}
              onSubmit={handleSubmit}
              pending={createMut.isPending || updateMut.isPending}
            />
          )}

          <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("stock.products.deleteTitle")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("stock.products.deleteDescription", {
                    name: toDelete?.name ?? "",
                    sku: toDelete?.sku ?? "",
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("stock.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (!toDelete) return;
                    deleteMut.mutate(toDelete.id, {
                      onSuccess: () => {
                        toast.success(t("stock.products.deleted"));
                        setToDelete(null);
                      },
                    });
                  }}
                >
                  {t("stock.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
}
