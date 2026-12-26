import { useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { useWorkingLocation } from "@/hooks/use-working-location";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeftRight, Plus } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { EmptyState } from "@/components/common/EmptyState";
import { ShipmentDialog } from "@/components/movements/ShipmentDialog";
import { MovementFormDialog } from "@/components/movements/MovementFormDialog";
import { PhysicalCountDialog } from "@/components/movements/PhysicalCountDialog";
import { MovementDetailDialog } from "@/components/movements/MovementDetailDialog";
import { useCreateMovement, useMovements, useProducts } from "@/hooks/queries";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canMutateInventory } from "@/lib/role-access";
import { dateTime } from "@/lib/format";
import { toast } from "sonner";
import type { StockMovement } from "@/types";

export const Route = createFileRoute("/_app/stock-movements")({
  component: MovementsPage,
});

const typeColor: Record<string, string> = {
  IN: "bg-success/15 text-success border-success/30",
  OUT: "bg-destructive/15 text-destructive border-destructive/30",
  TRANSFER: "bg-info/15 text-info border-info/30",
  ADJUSTMENT: "bg-warning/15 text-warning border-warning/30",
};

function MovementsPage() {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const { user } = useCurrentUser();
  const readOnly = user ? !canMutateInventory(user.role) : false;
  const movements = useMovements();
  const products = useProducts();
  const { warehouses, current, remember, refresh } = useWorkingLocation();
  const createMut = useCreateMovement();
  const [shipmentView, setShipmentView] = useState<string | null>(null);
  const [countsOpen, setCountsOpen] = useState(false);
  const [filter, setFilter] = useState<string>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<StockMovement | null>(null);

  const data = (movements.data ?? []).filter((m) => filter === "all" || m.type === filter);

  const productName = (m: StockMovement) =>
    m.productName ?? products.data?.find((p) => p.id === m.productId)?.name ?? m.productId;
  const userName = (m: StockMovement) => m.userName ?? "—";
  const fromLabel = (m: StockMovement) =>
    m.type === "IN" ? (m.provider ?? "—") : whName(m.fromWarehouseId);
  const toLabel = (m: StockMovement) =>
    m.type === "OUT" ? (m.recipient ?? "—") : whName(m.toWarehouseId);

  const whName = (id?: string) =>
    id ? (warehouses.data?.find((w) => w.id === id)?.name ?? "—") : "—";

  return (
    <div>
      <PageHeader
        title={t("stock.movements.title")}
        description={readOnly ? t("stock.movements.readOnly") : t("stock.movements.description")}
        actions={
          <div className="flex flex-wrap gap-2">
            {user && user.role !== "cashier" && (
              <Button variant="outline" onClick={() => setShipmentView("")}>
                {t("shipments.title")}
              </Button>
            )}
            {user && user.role !== "cashier" && (
              <Button variant="outline" onClick={() => setCountsOpen(true)}>
                {t("counts.title")}
              </Button>
            )}
            {!readOnly && (
              <Button
                disabled={!products.data?.length || !warehouses.data?.length}
                onClick={() => setDialogOpen(true)}
              >
                <Plus className="mr-2 h-4 w-4" /> {t("stock.movements.record")}
              </Button>
            )}
          </div>
        }
      />
      <Card className="p-4">
        <div className="mb-4 flex items-center justify-between">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger aria-label={t("stock.type")} className="w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("stock.movements.all")}</SelectItem>
              <SelectItem value="IN">{t("stock.movement.IN")}</SelectItem>
              <SelectItem value="OUT">{t("stock.movement.OUT")}</SelectItem>
              <SelectItem value="TRANSFER">{t("stock.movement.TRANSFER")}</SelectItem>
              <SelectItem value="ADJUSTMENT">{t("stock.movement.ADJUSTMENT")}</SelectItem>
            </SelectContent>
          </Select>
          <div className="text-xs text-muted-foreground">
            {t("stock.movements.count", { count: data.length })}
          </div>
        </div>

        {movements.isLoading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : data.length === 0 ? (
          <EmptyState
            icon={ArrowLeftRight}
            title={t("stock.movements.none")}
            description={t("stock.movements.noMatch")}
            action={
              !readOnly ? (
                <Button
                  disabled={!products.data?.length || !warehouses.data?.length}
                  onClick={() => setDialogOpen(true)}
                >
                  <Plus className="mr-2 h-4 w-4" /> {t("stock.movements.record")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-hidden rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("stock.product")}</TableHead>
                  <TableHead>{t("stock.type")}</TableHead>
                  <TableHead className="text-right">{t("stock.qty")}</TableHead>
                  <TableHead>{t("stock.from")}</TableHead>
                  <TableHead>{t("stock.to")}</TableHead>
                  <TableHead>{t("stock.user")}</TableHead>
                  <TableHead>{t("stock.when")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((m) => (
                  <TableRow
                    key={m.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => setSelected(m)}
                  >
                    <TableCell className="font-medium">{productName(m)}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={typeColor[m.type]}>
                        {t(`stock.movement.${m.type}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.qty > 0 ? `+${m.qty}` : m.qty}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{fromLabel(m)}</TableCell>
                    <TableCell className="text-muted-foreground">{toLabel(m)}</TableCell>
                    <TableCell>{userName(m)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {dateTime(m.timestamp, language, businessTimeZone)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      {!readOnly && dialogOpen && products.data && warehouses.data && (
        <MovementFormDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          defaultProduct={products.data[0]}
          warehouses={warehouses.data}
          workingWarehouseId={current?.id ?? null}
          refreshWarehouses={refresh}
          onDispatched={
            user && user.role !== "cashier"
              ? (detail) => {
                  remember(detail.shipment.fromWarehouseId);
                  setDialogOpen(false);
                  setShipmentView(detail.shipment.id);
                }
              : undefined
          }
          pending={createMut.isPending}
          onSubmit={(input) =>
            createMut.mutate(input, {
              onSuccess: () => {
                const usedLocation = input.fromWarehouseId ?? input.toWarehouseId;
                if (usedLocation) remember(usedLocation);
                toast.success(t("stock.movements.recorded"));
                setDialogOpen(false);
              },
            })
          }
        />
      )}

      {shipmentView !== null && user && (
        <ShipmentDialog
          key={user.id + ":" + user.ecosystemId}
          initialId={shipmentView}
          onClose={() => setShipmentView(null)}
          user={user}
          products={products.data ?? []}
          warehouses={warehouses.data ?? []}
        />
      )}
      {countsOpen && user && (
        <PhysicalCountDialog
          onClose={() => setCountsOpen(false)}
          products={products.data ?? []}
          warehouses={warehouses.data ?? []}
          location={current?.id ?? ""}
          readOnly={readOnly || !warehouses.data?.length}
        />
      )}
      <MovementDetailDialog
        movement={selected}
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
        products={products.data ?? []}
        warehouses={warehouses.data ?? []}
      />
    </div>
  );
}
