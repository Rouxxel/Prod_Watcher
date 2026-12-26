import { useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { TableSkeleton } from "@/components/common/TableSkeleton";
import { ReceivingPreviewPanel } from "@/components/suppliers/ReceivingPreviewPanel";
import { SupplierFormDialog } from "@/components/suppliers/SupplierFormDialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { suppliersService, type Supplier } from "@/services/suppliers.service";

export const Route = createFileRoute("/_app/suppliers")({ component: SuppliersPage });

function SuppliersPage() {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const [draftSearch, setDraftSearch] = useState("");
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const returnToPreviewButton = useRef(false);
  const [editor, setEditor] = useState<{ supplier: Supplier | null } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Supplier | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const directoryKey = ["suppliers", user?.ecosystemId, user?.id, user?.role];
  const directory = useQuery({
    queryKey: [...directoryKey, search, includeArchived],
    queryFn: () => suppliersService.search(search, includeArchived),
    enabled: user?.role === "admin",
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: directoryKey });
  const archive = useMutation({
    mutationFn: suppliersService.archive,
    onSuccess: () => {
      dialogTrigger.current = null;
      void refresh();
      setArchiveTarget(null);
      toast.success(t("suppliers.archivedSuccess"));
    },
  });

  function restoreFocus(event: Event) {
    event.preventDefault();
    const trigger = dialogTrigger.current;
    if (trigger?.isConnected) trigger.focus();
    else searchInput.current?.focus();
  }

  if (receiving) {
    return (
      <ReceivingPreviewPanel
        onClose={() => {
          returnToPreviewButton.current = true;
          setReceiving(false);
        }}
      />
    );
  }

  return (
    <div>
      <PageHeader
        title={t("suppliers.title")}
        actions={
          <>
            <Button
              variant="secondary"
              ref={(button) => {
                if (button && returnToPreviewButton.current) {
                  returnToPreviewButton.current = false;
                  button.focus();
                }
              }}
              onClick={() => setReceiving(true)}
            >
              {t("receiving.title")}
            </Button>
            <Button
              onClick={(event) => {
                dialogTrigger.current = event.currentTarget;
                setEditor({ supplier: null });
              }}
            >
              {t("suppliers.add")}
            </Button>
          </>
        }
      />
      <Card className="p-4">
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const submitted = draftSearch.trim();
            if (search === submitted) void directory.refetch();
            else setSearch(submitted);
          }}
        >
          <div className="grid w-full gap-2 sm:w-auto">
            <Label htmlFor="supplier-search">{t("suppliers.searchByName")}</Label>
            <Input
              ref={searchInput}
              id="supplier-search"
              type="search"
              maxLength={128}
              value={draftSearch}
              onChange={(event) => setDraftSearch(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            {t("suppliers.search")}
          </Button>
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeArchived}
              className="accent-primary"
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            {t("suppliers.includeArchived")}
          </label>
        </form>
        {directory.isPending ? (
          <TableSkeleton rows={5} cols={5} />
        ) : directory.isError ? (
          <div className="grid justify-items-center gap-3" role="alert">
            <p>{t("suppliers.loadError")}</p>
            <Button variant="outline" onClick={() => void directory.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : directory.data.length === 0 ? (
          <EmptyState icon={Truck} title={t("suppliers.noResults")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("suppliers.name")}</TableHead>
                <TableHead>{t("suppliers.contact")}</TableHead>
                <TableHead>{t("suppliers.paymentTerms")}</TableHead>
                <TableHead>{t("suppliers.status")}</TableHead>
                <TableHead>{t("suppliers.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {directory.data.map((supplier) => (
                <TableRow key={supplier.id}>
                  <TableCell className="max-w-52 font-medium whitespace-normal break-words">
                    {supplier.name}
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal break-words">
                    <div>{supplier.contactName}</div>
                    <div>{supplier.contactEmail}</div>
                    <div>{supplier.contactPhone}</div>
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-pre-wrap break-words">
                    {supplier.paymentTerms}
                  </TableCell>
                  <TableCell>
                    {t(supplier.archivedAt ? "suppliers.archived" : "suppliers.active")}
                  </TableCell>
                  <TableCell>
                    {!supplier.archivedAt && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            dialogTrigger.current = event.currentTarget;
                            setEditor({ supplier });
                          }}
                        >
                          {t("suppliers.edit")}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            dialogTrigger.current = event.currentTarget;
                            archive.reset();
                            setArchiveTarget(supplier);
                          }}
                        >
                          {t("suppliers.archive")}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {editor && (
        <SupplierFormDialog
          supplier={editor.supplier}
          restoreFocus={restoreFocus}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            void refresh();
            toast.success(t("suppliers.saved"));
          }}
        />
      )}
      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open && !archive.isPending) setArchiveTarget(null);
        }}
      >
        {archiveTarget && (
          <AlertDialogContent onCloseAutoFocus={restoreFocus}>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("suppliers.archive")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("suppliers.archiveDescription", { name: archiveTarget.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {archive.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t("suppliers.archiveError")}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={archive.isPending}>
                {t("suppliers.cancel")}
              </AlertDialogCancel>
              <Button disabled={archive.isPending} onClick={() => archive.mutate(archiveTarget.id)}>
                {t("suppliers.archive")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}
