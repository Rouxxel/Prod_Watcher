import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useI18n } from "@/hooks/use-i18n";
import { isApiError } from "@/services/api";
import { usersService } from "@/services/users.service";
import { warehousesService } from "@/services/warehouses.service";
import type { User } from "@/types";

export function WarehouseAssignmentsDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { t } = useI18n();
  const data = useQuery({
    queryKey: ["employeeWarehouseAssignments", user.ecosystemId, user.id],
    queryFn: async () => {
      const [assignment, sites] = await Promise.all([
        usersService.assignments(user.id),
        warehousesService.list(true),
      ]);
      return { assignment, sites };
    },
    staleTime: 0,
  });
  const [draft, setDraft] = useState<{ expected: string[]; selected: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<"stale" | "failed" | null>(null);
  const selected = draft?.selected ?? data.data?.assignment.warehouseIds ?? [];

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await usersService.replaceAssignments(user.id, draft.expected, draft.selected);
      onClose();
    } catch (err) {
      setIssue(isApiError(err) && err.status === 409 ? "stale" : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("management.assignedLocations")}</DialogTitle>
          <DialogDescription>
            {t("management.assignmentFor", { name: user.name })}
          </DialogDescription>
        </DialogHeader>
        {data.isPending ? (
          <p>{t("management.loading")}</p>
        ) : data.isError ? (
          <p role="alert">{t("management.assignmentFailed")}</p>
        ) : data.data.assignment.workspaceWide ? (
          <p>{t("management.allLocations")}</p>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {data.data.sites.length === 0 && <p>{t("management.noAssignmentSites")}</p>}
            {data.data.sites.map((site) => (
              <label key={site.id} className="flex items-center gap-2">
                <Checkbox
                  checked={selected.includes(site.id)}
                  disabled={busy || issue === "stale"}
                  onCheckedChange={(checked) => {
                    setDraft({
                      expected: draft?.expected ?? data.data.assignment.warehouseIds,
                      selected:
                        checked === true
                          ? [...selected, site.id]
                          : selected.filter((x) => x !== site.id),
                    });
                    setIssue(null);
                  }}
                />
                {site.name}
              </label>
            ))}
          </div>
        )}
        {issue && (
          <p role="alert">
            {t(issue === "stale" ? "management.assignmentsChanged" : "management.assignmentFailed")}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("management.cancel")}
          </Button>
          {(issue === "stale" || data.isError) && (
            <Button
              variant="outline"
              disabled={data.isFetching}
              onClick={async () => {
                const fresh = await data.refetch();
                if (fresh.isSuccess) {
                  setDraft(null);
                  setIssue(null);
                }
              }}
            >
              {t("management.reloadAssignments")}
            </Button>
          )}
          <Button
            disabled={
              !draft ||
              busy ||
              data.isError ||
              issue === "stale" ||
              data.data?.assignment.workspaceWide
            }
            onClick={save}
          >
            {t("management.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
