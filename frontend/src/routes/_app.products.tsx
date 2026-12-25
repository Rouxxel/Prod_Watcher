import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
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
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useBusinessMode } from "@/hooks/use-business-mode";
import {
  useProducts,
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
  const stockWarehouseId = warehouseFilter === "all" ? undefined : warehouseFilter;
  const products = useProducts(stockWarehouseId);
  const createMut = useCreateProduct();
  const updateMut = useUpdateProduct();
  const deleteMut = useDeleteProduct();
  const { isSingleLocation, setDetectedWarehouseCount } = useBusinessMode();

  useEffect(() => {
    if (warehouses.data) setDetectedWarehouseCount(warehouses.data.length);
  }, [warehouses.data, setDetectedWarehouseCount]);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [stockLevel, setStockLevel] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [toDelete, setToDelete] = useState<Product | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(products.data?.map((p) => p.category) ?? [])),
    [products.data],
  );

  const filtered = useMemo(() => {
    return (products.data ?? []).filter((p) => {
      const q = query.toLowerCase();
      if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) return false;
      if (category !== "all" && p.category !== category) return false;
      if (warehouseFilter !== "all") {
        const stockedHere = p.stock > 0;
        const defaultHere = p.warehouseId === warehouseFilter;
        if (!stockedHere && !defaultHere) return false;
      }
      if (stockLevel === "out" && p.stock !== 0) return false;
      if (stockLevel === "low" && (p.stock === 0 || p.stock > p.lowStockThreshold)) return false;
      if (stockLevel === "ok" && p.stock <= p.lowStockThreshold) return false;
      return true;
    });
  }, [products.data, query, category, stockLevel, warehouseFilter]);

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
        onSuccess: () => {
          toast.success(t("stock.products.created"));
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
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label={t("stock.category")} className="w-[160px]">
              <SelectValue placeholder={t("stock.category")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("stock.categories.all")}</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!isSingleLocation && (
            <Select value={warehouseFilter} onValueChange={setWarehouseFilter}>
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
          <Select value={stockLevel} onValueChange={setStockLevel}>
            <SelectTrigger aria-label={t("stock.level.label")} className="w-[160px]">
              <SelectValue placeholder={t("stock.level.label")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("stock.level.all")}</SelectItem>
              <SelectItem value="out">{t("stock.level.outOfStock")}</SelectItem>
              <SelectItem value="low">{t("stock.level.lowStock")}</SelectItem>
              <SelectItem value="ok">{t("stock.level.available")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {products.isLoading ? (
          <TableSkeleton rows={8} cols={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Package}
            title={
              products.data?.length === 0
                ? t("stock.products.noneYet")
                : t("stock.products.noneFound")
            }
            description={
              products.data?.length === 0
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
                {filtered.map((p) => (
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
                    <TableCell className="font-medium">{p.name}</TableCell>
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
                        {warehouseName(p.warehouseId)}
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
