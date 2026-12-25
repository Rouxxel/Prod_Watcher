import { useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { auditLabels } from "@/components/audit/audit-labels";
import { dateTime, shortId } from "@/lib/format";
import type { AuditEntry } from "@/types";

export const Route = createFileRoute("/_app/audit")({
  component: AuditPage,
});

function AuditPage() {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  const audit = useAudit();
  const [selected, setSelected] = useState<AuditEntry | null>(null);

  return (
    <div>
      <PageHeader title={t("management.inventoryAudit")} description={t("management.auditDesc")} />
      <Card className="p-4">
        {audit.isLoading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : (audit.data?.length ?? 0) === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("management.noEntries")} />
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
                      onClick={() => setSelected(a)}
                    >
                      <TableCell>
                        <Badge
                          variant="outline"
                          className="bg-primary/15 text-primary-foreground border-primary/30"
                        >
                          {labels.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground" title={a.entityId}>
                        {labels.entity} · {a.entityLabel ?? shortId(a.entityId)}
                      </TableCell>
                      <TableCell title={a.userId ?? undefined}>{labels.actor}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {labels.details || "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {dateTime(a.timestamp, language, businessTimeZone)}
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
        onOpenChange={(open) => !open && setSelected(null)}
      />
    </div>
  );
}
