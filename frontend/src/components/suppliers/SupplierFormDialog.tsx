import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/hooks/use-i18n";
import { validationMessageKey } from "@/lib/api-error";
import { isApiError } from "@/services/api";
import { suppliersService, type Supplier } from "@/services/suppliers.service";

type Props = {
  supplier: Supplier | null;
  onClose: () => void;
  onSaved: () => void;
  restoreFocus: (event: Event) => void;
};

export function SupplierFormDialog({ supplier, onClose, onSaved, restoreFocus }: Props) {
  const { t } = useI18n();
  const [missingName, setMissingName] = useState(false);
  const save = useMutation({
    mutationFn: (details: Parameters<typeof suppliersService.save>[0]) => {
      return suppliersService.save(details, supplier?.id);
    },
    onSuccess: onSaved,
  });
  const code = isApiError(save.error) ? save.error.code : undefined;
  const errorMessage =
    code === "SUPPLIER_NAME_ALREADY_EXISTS"
      ? "suppliers.nameTaken"
      : code === "SUPPLIER_ARCHIVED"
        ? "suppliers.supplierArchived"
        : (validationMessageKey(code) ?? "suppliers.saveError");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (field: string) => String(form.get(field) ?? "").trim();
    const name = value("name");
    setMissingName(!name);
    if (!name) {
      save.reset();
      event.currentTarget.querySelector<HTMLInputElement>('[name="name"]')?.focus();
      return;
    }
    save.mutate({
      name,
      contactName: value("contactName") || null,
      contactEmail: value("contactEmail") || null,
      contactPhone: value("contactPhone") || null,
      paymentTerms: value("paymentTerms") || null,
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
        <DialogHeader>
          <DialogTitle>{t(supplier ? "suppliers.edit" : "suppliers.add")}</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" noValidate onSubmit={submit}>
          <fieldset className="grid gap-4" disabled={save.isPending}>
            <div className="grid gap-2">
              <Label htmlFor="supplier-name">{t("suppliers.name")}</Label>
              <Input
                id="supplier-name"
                name="name"
                maxLength={128}
                required
                defaultValue={supplier?.name}
                aria-invalid={missingName}
                aria-describedby={missingName ? "supplier-form-error" : undefined}
                onChange={() => setMissingName(false)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="supplier-contact-name">{t("suppliers.contactName")}</Label>
              <Input
                id="supplier-contact-name"
                name="contactName"
                maxLength={128}
                defaultValue={supplier?.contactName ?? ""}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="supplier-contact-email">{t("suppliers.contactEmail")}</Label>
              <Input
                id="supplier-contact-email"
                name="contactEmail"
                type="email"
                maxLength={254}
                defaultValue={supplier?.contactEmail ?? ""}
                aria-invalid={code === "INVALID_EMAIL"}
                aria-describedby={code === "INVALID_EMAIL" ? "supplier-form-error" : undefined}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="supplier-contact-phone">{t("suppliers.contactPhone")}</Label>
              <Input
                id="supplier-contact-phone"
                name="contactPhone"
                type="tel"
                maxLength={64}
                defaultValue={supplier?.contactPhone ?? ""}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="supplier-terms">{t("suppliers.paymentTerms")}</Label>
              <Textarea
                id="supplier-terms"
                name="paymentTerms"
                maxLength={500}
                defaultValue={supplier?.paymentTerms ?? ""}
              />
            </div>
          </fieldset>
          {(missingName || save.isError) && (
            <p id="supplier-form-error" role="alert" className="text-sm text-destructive">
              {missingName ? t("common.required", { field: t("suppliers.name") }) : t(errorMessage)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
              {t("suppliers.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t("suppliers.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
