import { useSettingsContext } from "@/hooks/use-settings";
import { useI18n } from "@/hooks/use-i18n";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { auditLabels } from "./audit-labels";
import { dateTime, shortId } from "@/lib/format";
import type { AuditEntry } from "@/types";

interface Props {
  entry: AuditEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function DetailField({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
  );
}

export function AuditDetailDialog({ entry, open, onOpenChange }: Props) {
  const { t, language } = useI18n();
  const { businessTimeZone } = useSettingsContext();
  if (!entry) return null;

  const labels = auditLabels(entry, t);
  const entityDisplay = `${labels.entity} · ${entry.entityLabel ?? shortId(entry.entityId)}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("management.auditEntry")}</DialogTitle>
        </DialogHeader>
        <dl className="relative z-[1] grid grid-cols-2 gap-x-4 gap-y-4">
          <DetailField label={t("management.action")}>
            <Badge
              variant="outline"
              className="bg-primary/15 text-primary-foreground border-primary/30"
            >
              {labels.action}
            </Badge>
          </DetailField>
          <DetailField label={t("management.entity")}>{entityDisplay}</DetailField>
          <DetailField label={t("management.user")}>{labels.actor}</DetailField>
          <DetailField label={t("management.when")}>
            {dateTime(entry.timestamp, language, businessTimeZone ?? "UTC")}
          </DetailField>
          {labels.details && (
            <DetailField label={t("management.details")} className="col-span-2">
              <p className="whitespace-pre-wrap text-muted-foreground">{labels.details}</p>
            </DetailField>
          )}
        </dl>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t("management.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
