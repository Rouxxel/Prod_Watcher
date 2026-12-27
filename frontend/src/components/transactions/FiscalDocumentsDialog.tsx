import { useMutation, useQuery } from "@tanstack/react-query";
import { DownloadProgress } from "@/components/common/DownloadProgress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useI18n } from "@/hooks/use-i18n";
import { apiErrorReason } from "@/lib/api-error";
import { transactionsService, type FiscalDocument } from "@/services/transactions.service";

function FiscalDocumentRow({
  transactionId,
  document,
  originalReference,
}: {
  transactionId: string;
  document: FiscalDocument;
  originalReference?: string;
}) {
  const { t } = useI18n();
  const reprint = useMutation({
    networkMode: "always",
    mutationFn: () =>
      transactionsService.downloadFiscalDocument(transactionId, document.operationId),
  });
  const issued = document.status === "ISSUED";

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">
          {t(document.kind === "SALE" ? "shop.fiscal.original" : "shop.fiscal.correction")}
        </strong>
        <Badge
          variant="outline"
          className={issued ? "border-success/30 text-success" : "border-warning/30 text-warning"}
        >
          {t(issued ? "shop.fiscal.issued" : "shop.fiscal.pending")}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("shop.fiscal.language", { language: document.language })}
      </p>
      {document.providerReference && (
        <p className="break-all text-sm text-muted-foreground">
          {t("shop.fiscal.reference", { reference: document.providerReference })}
        </p>
      )}
      {originalReference && (
        <p className="break-all text-sm text-muted-foreground">
          {t("shop.fiscal.corrects", { reference: originalReference })}
        </p>
      )}
      {issued && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={reprint.isPending}
          onClick={() => reprint.mutate()}
        >
          {t("shop.fiscal.download")}
        </Button>
      )}
      {reprint.isPending && <DownloadProgress />}
      {reprint.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("shop.fiscal.downloadError")} {apiErrorReason(reprint.error)}
        </p>
      )}
    </li>
  );
}

function DocumentList({ transactionId }: { transactionId: string }) {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const documents = useQuery({
    queryKey: ["fiscal-documents", user?.id, user?.ecosystemId, user?.role, transactionId],
    queryFn: () => transactionsService.fiscalDocuments(transactionId),
    enabled: Boolean(user),
    gcTime: 0,
  });

  if (documents.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("shop.loading")}
      </p>
    );
  }

  if (documents.isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">
          {t("shop.fiscal.loadError")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void documents.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  if (!documents.data.length) {
    return <p className="text-sm text-muted-foreground">{t("shop.fiscal.empty")}</p>;
  }

  const references = new Map(
    documents.data.map(({ operationId, providerReference }) => [
      operationId,
      providerReference ?? operationId,
    ]),
  );

  return (
    <ul className="space-y-2">
      {documents.data.map((document) => (
        <FiscalDocumentRow
          key={document.operationId}
          transactionId={transactionId}
          document={document}
          originalReference={
            document.originalOperationId
              ? (references.get(document.originalOperationId) ?? document.originalOperationId)
              : undefined
          }
        />
      ))}
    </ul>
  );
}

export function FiscalDocumentsDialog({
  transactionId,
  label,
}: {
  transactionId: string;
  label: string;
}) {
  const { t } = useI18n();

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t("shop.fiscal.open", { id: label })}
        >
          {t("shop.fiscal.title")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("shop.fiscal.title")}</DialogTitle>
          <DialogDescription>{t("shop.fiscal.transaction", { id: label })}</DialogDescription>
        </DialogHeader>
        <DocumentList transactionId={transactionId} />
      </DialogContent>
    </Dialog>
  );
}
