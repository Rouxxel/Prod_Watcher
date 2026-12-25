import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { useWorkingLocation } from "@/hooks/use-working-location";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Pencil,
  Plus,
  Trash2,
  Warehouse as WarehouseIcon,
  MapPin,
  Package,
  AlertTriangle,
  Store,
} from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { WarehouseFormDialog } from "@/components/warehouses/WarehouseFormDialog";
import {
  useCreateWarehouse,
  useDeleteWarehouse,
  useProducts,
  useUpdateWarehouse,
} from "@/hooks/queries";
import { useBusinessMode } from "@/hooks/use-business-mode";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { addCurrencyTotal, formatCurrencyTotals } from "@/lib/currency-totals";
import { toast } from "sonner";
import type { Warehouse, WarehouseInput } from "@/types";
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

export const Route = createFileRoute("/_app/warehouses")({
  component: WarehousesPage,
});

function WarehousesPage() {
  const { t, language } = useI18n();
  const { baseCurrency } = useSettingsContext();
  const { data: currencies } = useCurrencies();
  const minorUnits = new Map(currencies?.map(({ code, minorUnits }) => [code, minorUnits]));
  const { user } = useCurrentUser();
  const readOnly = user?.role !== "admin" && user?.role !== "warehouse_manager";
  const { warehouses, current, remember } = useWorkingLocation();
  const products = useProducts();
  const createMut = useCreateWarehouse();
  const updateMut = useUpdateWarehouse();
  const deleteMut = useDeleteWarehouse();
  const { isSingleLocation, setDetectedWarehouseCount } = useBusinessMode();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [first, setFirst] = useState(false);
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [toDelete, setToDelete] = useState<Warehouse | null>(null);

  useEffect(() => {
    if (warehouses.data) setDetectedWarehouseCount(warehouses.data.length);
  }, [warehouses.data, setDetectedWarehouseCount]);

  const stats = (warehouseId: string) => {
    const items = (products.data ?? []).flatMap((p) => {
      const stock = p.stockByWarehouse?.[warehouseId];
      if (stock !== undefined) return [{ ...p, stock }];
      return p.warehouseId === warehouseId
        ? [{ ...p, stock: p.stockByWarehouse ? 0 : p.stock }]
        : [];
    });
    const totals = new Map<string | null, number>();
    for (const product of items)
      addCurrencyTotal(totals, product.priceCurrency ?? "USD", product.stock * product.price);
    return {
      count: items.length,
      units: items.reduce((s, p) => s + p.stock, 0),
      value: totals,
      low: items.filter((p) => p.stock <= p.lowStockThreshold).length,
    };
  };

  const handleSubmit = (input: WarehouseInput) => {
    if (editing) {
      updateMut.mutate(
        { id: editing.id, input },
        {
          onSuccess: () => {
            toast.success(t("stock.warehouses.updated"));
            setDialogOpen(false);
            setEditing(null);
          },
        },
      );
    } else {
      createMut.mutate(
        { input, first },
        {
          onSuccess: (warehouse) => {
            if (first) remember(warehouse.id);
            toast.success(t(first ? "stock.warehouses.firstReady" : "stock.warehouses.created"));
            setDialogOpen(false);
          },
        },
      );
    }
  };

  return (
    <div>
      <PageHeader
        title={isSingleLocation ? t("stock.location") : t("stock.warehouses.title")}
        description={
          readOnly
            ? isSingleLocation
              ? t("stock.warehouses.singleReadOnly")
              : t("stock.warehouses.multiReadOnly")
            : isSingleLocation
              ? t("stock.warehouses.singleDescription")
              : t("stock.warehouses.multiDescription")
        }
        actions={
          user?.role === "admin" && Boolean(warehouses.data?.length) ? (
            <Button
              onClick={() => {
                setEditing(null);
                setFirst(false);
                setDialogOpen(true);
              }}
            >
              <Plus className="mr-2 h-4 w-4" /> {t("stock.warehouses.add")}
            </Button>
          ) : undefined
        }
      />
      {isSingleLocation && (
        <Card className="mb-4 border-dashed">
          <CardContent className="flex items-start gap-3 p-4 text-sm">
            <Store className="mt-0.5 h-4 w-4 text-primary-foreground" />
            <div>
              <div className="font-medium">{t("stock.warehouses.singleMode")}</div>
              <p className="text-muted-foreground">{t("stock.warehouses.singleHint")}</p>
            </div>
          </CardContent>
        </Card>
      )}
      {warehouses.data && warehouses.data.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">{t("stock.warehouses.workingLocation")}</span>
          {warehouses.data.length === 1 ? (
            <span className="text-sm">{current?.name}</span>
          ) : (
            <Select value={current?.id ?? ""} onValueChange={remember}>
              <SelectTrigger aria-label={t("stock.warehouses.workingLocation")} className="w-56">
                <SelectValue placeholder={t("stock.movements.warehousePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {warehouses.data.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      {warehouses.isLoading || products.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : !warehouses.data ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {t("stock.warehouses.loadFailed")}
        </p>
      ) : warehouses.data.length === 0 ? (
        <EmptyState
          icon={WarehouseIcon}
          title={t("stock.warehouses.none")}
          description={
            user?.role === "admin" ? t("stock.warehouses.start") : t("stock.warehouses.unassigned")
          }
          action={
            user?.role === "admin" ? (
              <Button
                onClick={() => {
                  setFirst(true);
                  setDialogOpen(true);
                }}
              >
                <Plus className="mr-2 h-4 w-4" /> {t("stock.warehouses.addFirst")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {warehouses.data?.map((w) => {
            const s = stats(w.id);
            return (
              <Card key={w.id} className="overflow-hidden">
                <div className="h-1.5" style={{ background: "var(--gradient-primary)" }} />
                <CardContent className="p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <WarehouseIcon className="h-4 w-4 shrink-0 text-primary-foreground" />
                        <h3 className="truncate font-semibold">{w.name}</h3>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="h-3 w-3 shrink-0" />{" "}
                        <span className="truncate">{w.location}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {!readOnly && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            aria-label={t("stock.actions.editNamed", { name: w.name })}
                            onClick={() => {
                              setEditing(w);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            aria-label={t("stock.actions.deleteNamed", { name: w.name })}
                            onClick={() => setToDelete(w)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-5 grid grid-cols-3 gap-2 text-center">
                    {[
                      { label: t("stock.skus"), value: String(s.count) },
                      { label: t("stock.units"), value: String(s.units) },
                      {
                        label: t("stock.value"),
                        value: formatCurrencyTotals(s.value, language, baseCurrency, minorUnits),
                      },
                    ].map(({ label, value }) => {
                      const len = value.length;
                      const size =
                        len <= 4
                          ? "text-lg"
                          : len <= 7
                            ? "text-base"
                            : len <= 10
                              ? "text-sm"
                              : "text-xs";
                      return (
                        <div key={label} className="min-w-0 px-1">
                          <div className="text-xs text-muted-foreground">{label}</div>
                          <div
                            className={`mt-1 block w-full truncate font-semibold tabular-nums ${size}`}
                            title={value}
                          >
                            {value}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <Package className="h-3 w-3" /> {t("stock.warehouses.active")}
                    </span>
                    {s.low > 0 && (
                      <div className="flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
                        <AlertTriangle className="h-3 w-3" />{" "}
                        {t("stock.warehouses.lowCount", { count: s.low })}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {!readOnly && (
        <>
          <WarehouseFormDialog
            open={dialogOpen}
            onOpenChange={(o) => {
              setDialogOpen(o);
              if (!o) setEditing(null);
            }}
            initial={editing}
            first={first}
            onSubmit={handleSubmit}
            pending={createMut.isPending || updateMut.isPending}
          />

          <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("stock.warehouses.deleteTitle", { name: toDelete?.name ?? "" })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("stock.warehouses.deleteBlocked")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("stock.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (!toDelete) return;
                    deleteMut.mutate(toDelete.id, {
                      onSuccess: () => {
                        toast.success(t("stock.warehouses.deleted"));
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
