import { useI18n } from "@/hooks/use-i18n";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/services/api";
import { warehousesService } from "@/services/warehouses.service";
import type { Warehouse, WarehouseAddressOutcome, WarehouseCountry, WarehouseInput } from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: Warehouse | null;
  first?: boolean;
  onSubmit: (input: WarehouseInput) => Promise<void>;
  pending?: boolean;
  countries?: WarehouseCountry[];
  countriesFailed: boolean;
  retryCountries: () => void;
}

const empty = { name: "", countryCode: "", regionCode: "", streetAddress: "" };
const outcomeMessages = {
  MATCHED: "stock.warehouses.addressMatched",
  COUNTRY_MISMATCH: "stock.warehouses.addressCountryMismatch",
  REGION_MISMATCH: "stock.warehouses.addressRegionMismatch",
  UNVERIFIED: "stock.warehouses.addressUnverified",
} as const;
const selectClass =
  "h-9 w-full rounded-md border border-input bg-popover px-3 text-base shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 md:text-sm";

export function WarehouseFormDialog({
  open,
  onOpenChange,
  initial,
  first,
  onSubmit,
  pending,
  countries,
  countriesFailed,
  retryCountries,
}: Props) {
  const { t, language } = useI18n();
  const [form, setForm] = useState(empty);
  const [reviewAddress, setReviewAddress] = useState(false);
  const [saveOutcome, setSaveOutcome] = useState<WarehouseAddressOutcome>();
  const [saveFailed, setSaveFailed] = useState(false);
  const {
    mutate: checkAddress,
    reset: resetCheck,
    ...check
  } = useMutation({
    mutationFn: (address: NonNullable<WarehouseInput["address"]>) =>
      warehousesService.checkAddress(address, initial?.id),
  });

  useEffect(() => {
    if (open) {
      setForm({
        name: initial?.name ?? "",
        countryCode: initial?.address?.countryCode ?? "",
        regionCode: initial?.address?.regionCode ?? "",
        streetAddress: initial?.address?.streetAddress ?? "",
      });
      setReviewAddress(initial?.addressStatus === "REVIEW_REQUESTED");
      setSaveOutcome(undefined);
      setSaveFailed(false);
      resetCheck();
    }
  }, [open, initial, resetCheck]);

  const legacy = initial && !initial.address;
  const addressRequired = !legacy || Boolean(form.countryCode || form.streetAddress.trim());
  const byLabel = (a: WarehouseCountry["regions"][number], b: typeof a) =>
    a.labels[language].localeCompare(b.labels[language], language);
  const country = countries?.find((item) => item.code === form.countryCode);
  const regions = country?.regions ?? [];
  const addressReady =
    Boolean(country && form.streetAddress.trim()) &&
    (regions.length === 0 || regions.some((region) => region.code === form.regionCode));
  const address = {
    countryCode: form.countryCode,
    regionCode: form.regionCode || null,
    streetAddress: form.streetAddress.trim(),
  };
  const savedAddress = initial?.address;
  const unchanged =
    savedAddress?.countryCode === address.countryCode &&
    savedAddress.regionCode === address.regionCode &&
    savedAddress.streetAddress === address.streetAddress;
  const savedConfirmation =
    unchanged &&
    (initial?.addressStatus === "VERIFIED" || initial?.addressStatus === "REVIEW_APPROVED")
      ? initial.addressStatus
      : undefined;
  const outcome = saveOutcome ?? (check.isError ? "UNVERIFIED" : check.data?.outcome);
  const mismatch = outcome === "COUNTRY_MISMATCH" || outcome === "REGION_MISMATCH";

  function updateAddress(fields: Partial<Omit<typeof empty, "name">>) {
    setForm((current) => ({ ...current, ...fields }));
    setReviewAddress(false);
    setSaveOutcome(undefined);
    setSaveFailed(false);
    resetCheck();
  }

  async function save() {
    if (
      !form.name.trim() ||
      (addressRequired && !addressReady) ||
      mismatch ||
      check.isPending ||
      pending
    )
      return;
    setSaveFailed(false);
    try {
      await onSubmit({
        name: form.name.trim(),
        address: addressRequired ? address : undefined,
        reviewAddress:
          addressRequired &&
          (reviewAddress || (unchanged && initial?.addressStatus === "REVIEW_REQUESTED"))
            ? reviewAddress
            : undefined,
      });
    } catch (error) {
      const code = isApiError(error) ? error.code : undefined;
      if (code === "WAREHOUSE_ADDRESS_COUNTRY_MISMATCH") setSaveOutcome("COUNTRY_MISMATCH");
      else if (code === "WAREHOUSE_ADDRESS_REGION_MISMATCH") setSaveOutcome("REGION_MISMATCH");
      else setSaveFailed(true);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {initial
              ? t("stock.warehouses.edit")
              : first
                ? t("stock.warehouses.addFirst")
                : t("stock.warehouses.add")}
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="wh-name">{t("stock.name")}</Label>
            <Input
              id="wh-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={255}
              disabled={pending}
              required
            />
          </div>
          {legacy && (
            <div className="space-y-1.5 text-sm">
              <p>{t("stock.warehouses.legacyLocation")}</p>
              <p className="break-words text-muted-foreground">{initial.location}</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="wh-country">{t("stock.warehouses.country")}</Label>
            <select
              id="wh-country"
              className={selectClass}
              value={form.countryCode}
              disabled={!countries || pending}
              onChange={(e) => updateAddress({ countryCode: e.target.value, regionCode: "" })}
              required={addressRequired}
            >
              <option value="">{t("stock.warehouses.selectCountry")}</option>
              {countries &&
                [...countries].sort(byLabel).map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.labels[language]}
                  </option>
                ))}
            </select>
            {!countries && (
              <p
                role={countriesFailed ? "alert" : "status"}
                className="text-sm text-muted-foreground"
              >
                {t(
                  countriesFailed
                    ? "stock.warehouses.countriesFailed"
                    : "stock.warehouses.countriesLoading",
                )}
                {countriesFailed && (
                  <Button type="button" variant="link" onClick={retryCountries}>
                    {t("stock.warehouses.retryCountries")}
                  </Button>
                )}
              </p>
            )}
          </div>
          {regions.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="wh-region">{t("stock.warehouses.region")}</Label>
              <select
                id="wh-region"
                className={selectClass}
                value={form.regionCode}
                onChange={(e) => updateAddress({ regionCode: e.target.value })}
                disabled={pending}
                required
              >
                <option value="">{t("stock.warehouses.selectRegion")}</option>
                {[...regions].sort(byLabel).map((region) => (
                  <option key={region.code} value={region.code}>
                    {region.labels[language]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="wh-street">{t("stock.warehouses.streetAddress")}</Label>
            <Input
              id="wh-street"
              aria-describedby="wh-street-hint"
              value={form.streetAddress}
              onChange={(e) => updateAddress({ streetAddress: e.target.value })}
              disabled={pending}
              maxLength={255}
              required={addressRequired}
            />
            <p id="wh-street-hint" className="text-xs text-muted-foreground">
              {t("stock.warehouses.streetAddressHint")}
            </p>
          </div>
          {addressReady && (
            <div className="space-y-2 text-sm">
              {savedConfirmation ? (
                <p role="status">
                  {t(
                    savedConfirmation === "VERIFIED"
                      ? "stock.warehouses.addressVerified"
                      : "stock.warehouses.addressReviewApproved",
                  )}
                </p>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || check.isPending}
                    onClick={() => {
                      setSaveOutcome(undefined);
                      checkAddress(address);
                    }}
                  >
                    {t(
                      check.isPending
                        ? "stock.warehouses.addressChecking"
                        : "stock.warehouses.addressCheck",
                    )}
                  </Button>
                  {outcome && (
                    <p role={mismatch ? "alert" : "status"}>{t(outcomeMessages[outcome])}</p>
                  )}
                  {!mismatch && outcome !== "MATCHED" && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={reviewAddress}
                        disabled={pending}
                        onChange={(e) => setReviewAddress(e.target.checked)}
                      />
                      {t("stock.warehouses.addressReview")}
                    </label>
                  )}
                </>
              )}
            </div>
          )}
          {saveFailed && (
            <p role="alert" className="text-sm text-destructive">
              {t("stock.warehouses.addressSaveFailed")}
            </p>
          )}
          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {t("stock.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending || check.isPending || mismatch || (addressRequired && !addressReady)
              }
            >
              {initial
                ? t("stock.save")
                : first
                  ? t("stock.warehouses.createFirst")
                  : t("stock.warehouses.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
