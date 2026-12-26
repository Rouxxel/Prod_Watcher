import { useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { EmptyState } from "@/components/common/EmptyState";
import { AuditDetailDialog } from "@/components/audit/AuditDetailDialog";
import { useAudit } from "@/hooks/queries";
import { auditActorLabel, auditLabel, auditLabels } from "@/components/audit/audit-labels";
import { dateTime, shortId } from "@/lib/format";
import type { AuditFilters } from "@/services/audit.service";

export const Route = createFileRoute("/_app/audit")({
  component: AuditPage,
});

function FilterMenu({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  value?: string;
  options: Map<string, string>;
  onChange: (value?: string) => void;
}) {
  return (
    <Select
      value={value ?? "all"}
      onValueChange={(choice) => onChange(choice === "all" ? undefined : choice)}
    >
      <SelectTrigger aria-label={label} className="min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {[...options].map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AuditPage() {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const [filters, setFilters] = useState<AuditFilters>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const hasFilters = Object.values(filters).some(Boolean);
  const allEntries = useAudit();
  const filteredEntries = useAudit(filters, hasFilters);
  const audit = hasFilters ? filteredEntries : allEntries;
  const selected = audit.data?.find((entry) => entry.id === selectedId) ?? null;

  const { actions, entities, employees } = useMemo(() => {
    const actions = new Map<string, string>();
    const entities = new Map<string, string>();
    const employees = new Map<string, string>();
    for (const entry of allEntries.data ?? []) {
      actions.set(entry.action, auditLabel("action", entry.action, t));
      entities.set(entry.entity, auditLabel("entity", entry.entity, t));
      if (entry.userId) employees.set(entry.userId, auditActorLabel(entry, t));
    }
    return { actions, entities, employees };
  }, [allEntries.data, t]);

  function changeFilter(field: keyof AuditFilters, value?: string) {
    setSelectedId(null);
    setFilters((previous) => ({ ...previous, [field]: value || undefined }));
  }

  return (
    <div>
      <PageHeader title={t("management.inventoryAudit")} description={t("management.auditDesc")} />
      <Card className="p-4">
        <div className="mb-4 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
          <FilterMenu
            label={t("management.action")}
            all={t("management.auditAllActions")}
            value={filters.action}
            options={actions}
            onChange={(value) => changeFilter("action", value)}
          />
          <FilterMenu
            label={t("management.auditRecordType")}
            all={t("management.auditAllRecordTypes")}
            value={filters.entity}
            options={entities}
            onChange={(value) => changeFilter("entity", value)}
          />
          <FilterMenu
            label={t("management.auditEmployee")}
            all={t("management.auditAllEmployees")}
            value={filters.userId}
            options={employees}
            onChange={(value) => changeFilter("userId", value)}
          />
          <div className="space-y-2">
            <Label htmlFor="audit-from-day">{t("management.auditFromDay")}</Label>
            <Input
              id="audit-from-day"
              type="date"
              value={filters.fromDay ?? ""}
              onChange={(event) => changeFilter("fromDay", event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="audit-to-day">{t("management.auditToDay")}</Label>
            <Input
              id="audit-to-day"
              type="date"
              value={filters.toDay ?? ""}
              onChange={(event) => changeFilter("toDay", event.target.value)}
            />
          </div>
          <Button
            variant="outline"
            disabled={!hasFilters}
            onClick={() => {
              setFilters({});
              setSelectedId(null);
            }}
          >
            {t("management.auditClearFilters")}
          </Button>
        </div>

        {audit.isLoading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : audit.isError ? (
          <EmptyState icon={ClipboardCheck} title={t("management.auditLoadError")} />
        ) : (audit.data?.length ?? 0) === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title={t(hasFilters ? "management.auditNoMatches" : "management.noEntries")}
          />
        ) : (
          <div className="overflow-hidden rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("management.action")}</TableHead>
                  <TableHead>{t("management.entity")}</TableHead>
                  <TableHead>{t("management.byUser")}</TableHead>
                  <TableHead>{t("management.details")}</TableHead>
                  <TableHead>{t("management.when")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {audit.data?.map((a) => {
                  const labels = auditLabels(a, t);
                  return (
                    <TableRow
                      key={a.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setSelectedId(a.id)}
                    >
                      <TableCell>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                          aria-label={`${labels.action} · ${a.entityLabel ?? shortId(a.entityId)}`}
                          onClick={() => setSelectedId(a.id)}
                        >
                          <Badge
                            variant="outline"
                            className="bg-primary/15 text-primary-foreground border-primary/30"
                          >
                            {labels.action}
                          </Badge>
                        </button>
                      </TableCell>
                      <TableCell className="text-muted-foreground" title={a.entityId}>
                        {labels.entity} · {a.entityLabel ?? shortId(a.entityId)}
                      </TableCell>
                      <TableCell title={a.userId ?? undefined}>{labels.actor}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {labels.details || "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {dateTime(a.timestamp, language, businessTimeZone ?? "UTC")}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      <AuditDetailDialog
        entry={selected}
        open={selected !== null}
        onOpenChange={(open) => !open && setSelectedId(null)}
      />
    </div>
  );
}
