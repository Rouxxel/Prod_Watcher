import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { useWorkingLocation } from "@/hooks/use-working-location";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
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
import { InventoryReportPanel } from "@/components/common/InventoryReportPanel";
import {
  useApproveWarehouseAddress,
  useCreateWarehouse,
  useDeleteWarehouse,
  useCatalog,
  useUpdateWarehouse,
} from "@/hooks/queries";
import { useBusinessMode } from "@/hooks/use-business-mode";
import { useCurrentUser } from "@/hooks/use-current-user";
import { addCurrencyTotal, formatCurrencyTotals } from "@/lib/currency-totals";
import { warehousesService } from "@/services/warehouses.service";
import { toast } from "sonner";
import { isApiError } from "@/services/api";
import type { Warehouse, WarehouseAddress, WarehouseInput } from "@/types";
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
  validateSearch: (
    search: Record<string, unknown>,
  ): { cutoff?: string; reportWarehouseId?: string } => ({
    cutoff: typeof search.cutoff === "string" ? search.cutoff : undefined,
    reportWarehouseId:
      typeof search.reportWarehouseId === "string" ? search.reportWarehouseId : undefined,
  }),
});

function WarehousesPage() {
  const { t, language } = useI18n();
  const { baseCurrency } = useSettingsContext();
  const { data: currencies } = useCurrencies();
  const minorUnits = new Map(currencies?.map(({ code, minorUnits }) => [code, minorUnits]));
  const { user } = useCurrentUser();
  const readOnly = user?.role !== "admin" && user?.role !== "warehouse_manager";
  const { warehouses, remember } = useWorkingLocation();
  const { cutoff, reportWarehouseId } = Route.useSearch();
  const createMut = useCreateWarehouse();
  const updateMut = useUpdateWarehouse();
  const deleteMut = useDeleteWarehouse();
  const approveMut = useApproveWarehouseAddress();
  const { isSingleLocation, preference, setDetectedWarehouseCount } = useBusinessMode();
  const smallStore =
    !warehouses.isLoading && preference !== "multi" && (warehouses.data?.length ?? 0) <= 1;
  const catalog = useCatalog({ page: 0, size: 100 }, smallStore);
  const catalogPage = catalog.data;
  const completeCatalog =
    catalogPage && catalogPage.total === catalogPage.content.length
      ? catalogPage.content
      : undefined;
  const reportSite = reportWarehouseId ?? (smallStore ? warehouses.data?.[0]?.id : undefined);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [first, setFirst] = useState(false);
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [toDelete, setToDelete] = useState<Warehouse | null>(null);
  const [toApprove, setToApprove] = useState<{
    id: string;
    address: WarehouseAddress;
    location: string;
  } | null>(null);
  const reviewConflict =
    isApiError(approveMut.error) && approveMut.error.code === "WAREHOUSE_ADDRESS_REVIEW_CONFLICT";
  const countries = useQuery({
    queryKey: ["warehouse-countries"],
    queryFn: warehousesService.countries,
    enabled: dialogOpen || (warehouses.data?.some((warehouse) => warehouse.address) ?? false),
    staleTime: Infinity,
  });

  useEffect(() => {
    if (warehouses.data) setDetectedWarehouseCount(warehouses.data.length);
  }, [warehouses.data, setDetectedWarehouseCount]);

  const stats = (warehouseId: string) => {
    const items = (completeCatalog ?? []).flatMap((p) => {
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
      value: totals,
      low: items.filter((p) => p.stock <= p.lowStockThreshold).length,
    };
  };

  const handleSubmit = async (input: WarehouseInput) => {
    if (editing) {
      await updateMut.mutateAsync({ id: editing.id, input });
      toast.success(t("stock.warehouses.updated"));
      setEditing(null);
    } else {
      const warehouse = await createMut.mutateAsync({ input, first });
      if (first) remember(warehouse.id);
      toast.success(t(first ? "stock.warehouses.firstReady" : "stock.warehouses.created"));
    }
    setDialogOpen(false);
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
      {warehouses.isLoading || (smallStore && catalog.isLoading) ? (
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
            const s = smallStore && completeCatalog ? stats(w.id) : undefined;
            const address = w.address;
            const country = countries.data?.find(({ code }) => code === address?.countryCode);
            const region = country?.regions.find(({ code }) => code === address?.regionCode);
            const location = address
              ? [
                  address.streetAddress,
                  region?.labels[language] ?? address.regionCode,
                  country?.labels[language] ?? address.countryCode,
                ]
                  .filter(Boolean)
                  .join(", ")
              : w.location;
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
                        <span className="break-words">{location}</span>
                      </div>
                      {address && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t(
                            w.addressStatus === "VERIFIED"
                              ? "stock.warehouses.addressVerified"
                              : w.addressStatus === "REVIEW_REQUESTED"
                                ? "stock.warehouses.addressReviewRequested"
                                : w.addressStatus === "REVIEW_APPROVED"
                                  ? "stock.warehouses.addressReviewApproved"
                                  : "stock.warehouses.addressNotVerified",
                          )}
                        </p>
                      )}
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
                  {address && w.addressStatus === "REVIEW_REQUESTED" && user?.role === "admin" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => {
                        approveMut.reset();
                        setToApprove({ id: w.id, address, location });
                      }}
                    >
                      {t("stock.warehouses.addressApprove")}
                    </Button>
                  )}
                  {s && (
                    <div className="mt-5 grid grid-cols-2 gap-2 text-center">
                      {[
                        { label: t("stock.skus"), value: String(s.count) },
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
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <Package className="h-3 w-3" /> {t("stock.warehouses.active")}
                    </span>
                    {s && s.low > 0 && (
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

      {!!warehouses.data?.length && user?.role !== "cashier" && (
        <section id="warehouse-inventory-report">
          <InventoryReportPanel
            key={(cutoff ?? "") + ":" + (reportSite ?? "")}
            cutoff={cutoff}
            warehouseId={reportSite}
            warehouses={smallStore ? undefined : warehouses.data}
          />
        </section>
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
            countries={countries.data}
            countriesFailed={countries.isError}
            retryCountries={() => void countries.refetch()}
          />

          <AlertDialog open={!!toApprove} onOpenChange={(open) => !open && setToApprove(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("stock.warehouses.addressApprove")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("stock.warehouses.addressApprovePrompt")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <p className="break-words text-sm">{toApprove?.location}</p>
              {approveMut.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {t(
                    reviewConflict
                      ? "stock.warehouses.addressApproveConflict"
                      : "stock.warehouses.addressApproveError",
                  )}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={approveMut.isPending}>
                  {t("stock.cancel")}
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={approveMut.isPending || reviewConflict}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!toApprove) return;
                    approveMut.mutate(toApprove, { onSuccess: () => setToApprove(null) });
                  }}
                >
                  {t("stock.warehouses.addressApproveConfirm")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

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
