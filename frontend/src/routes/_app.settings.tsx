import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { countryCurrencies } from "@/lib/country-currencies";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useBusinessMode, type BusinessMode } from "@/hooks/use-business-mode";
import { useWarehouses } from "@/hooks/queries";
import { useCurrencies, useSettings, useUpdateSettings } from "@/hooks/use-settings";
import { toastApiError } from "@/lib/api-error";
import { dateTime } from "@/lib/format";
import { isValidEmail, notify, validation } from "@/lib/notify";
import type { BusinessCountry, WorkspaceSettings, WorkspaceSettingsUpdate } from "@/types";

export const Route = createFileRoute("/_app/settings")({
  component: SettingsPage,
});

interface SettingsForm {
  businessCountry: BusinessCountry | "";
  baseCurrency: string;
  businessTimeZone: string;
  salesEnabled: boolean;
  businessName: string;
  contactEmail: string;
  taxRatePercent: string;
  taxLabel: string;
  receiptFooter: string;
  receiptLogoUrl: string;
}

function settingsToForm(settings: WorkspaceSettings): SettingsForm {
  return {
    businessCountry: settings.businessCountry ?? "",
    baseCurrency: settings.baseCurrency ?? "",
    businessTimeZone: settings.businessTimeZone ?? "",
    salesEnabled: settings.salesEnabled ?? true,
    businessName: settings.businessName,
    contactEmail: settings.contactEmail,
    taxRatePercent: String(Number((settings.taxRate * 100).toFixed(4))),
    taxLabel: settings.taxLabel,
    receiptFooter: settings.receiptFooter ?? "",
    receiptLogoUrl: settings.receiptLogoUrl ?? "",
  };
}

function buildPatch(
  form: SettingsForm,
  settings: WorkspaceSettings,
): WorkspaceSettingsUpdate | null {
  const patch: WorkspaceSettingsUpdate = {};
  const name = form.businessName.trim();
  const email = form.contactEmail.trim();
  const footer = form.receiptFooter.trim() || null;
  const logoUrl = form.receiptLogoUrl.trim() || null;
  const taxRate = Number(form.taxRatePercent) / 100;

  if (form.businessCountry && form.businessCountry !== settings.businessCountry) {
    patch.businessCountry = form.businessCountry;
  }
  if (form.baseCurrency && form.baseCurrency !== settings.baseCurrency) {
    patch.baseCurrency = form.baseCurrency;
  }
  if (form.businessTimeZone && form.businessTimeZone !== settings.businessTimeZone) {
    patch.businessTimeZone = form.businessTimeZone;
  }
  if (form.salesEnabled !== (settings.salesEnabled ?? true)) patch.salesEnabled = form.salesEnabled;

  if (name !== settings.businessName) patch.businessName = name;
  if (email !== settings.contactEmail) patch.contactEmail = email;
  if (Math.abs(taxRate - settings.taxRate) > 0.0001) patch.taxRate = taxRate;
  if (form.taxLabel.trim() !== settings.taxLabel) patch.taxLabel = form.taxLabel.trim();
  if (footer !== settings.receiptFooter) patch.receiptFooter = footer;
  if (logoUrl !== settings.receiptLogoUrl) patch.receiptLogoUrl = logoUrl;

  return Object.keys(patch).length > 0 ? patch : null;
}

function isFormDirty(form: SettingsForm, settings: WorkspaceSettings): boolean {
  return buildPatch(form, settings) !== null;
}

function SettingsPage() {
  const { t, language } = useI18n();
  const { data: settings, isLoading } = useSettings();
  const updateSettings = useUpdateSettings();
  const { preference, setPreference, isSingleLocation } = useBusinessMode();
  const warehouses = useWarehouses();
  const count = warehouses.data?.length ?? 0;

  const [form, setForm] = useState<SettingsForm | null>(null);
  const [logoPreviewError, setLogoPreviewError] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setForm(settingsToForm(settings));
    setLogoPreviewError(false);
  }, [settings]);

  const dirty = useMemo(
    () => (form && settings ? isFormDirty(form, settings) : false),
    [form, settings],
  );

  const handleBusinessModeChange = (mode: BusinessMode) => {
    const previous = preference;
    setPreference(mode);
    updateSettings.mutate(
      { businessMode: mode },
      {
        onSuccess: () => notify.success(t("management.modeUpdated")),
        onError: (err) => {
          setPreference(previous);
          toastApiError(err, t("management.modeError"));
        },
      },
    );
  };

  const handleSave = () => {
    if (!form || !settings) return;

    const name = form.businessName.trim();
    if (name !== settings.businessName && !name) {
      validation.requiredField(t("management.businessName"));
      return;
    }

    const email = form.contactEmail.trim();
    // A newly created workspace can have an empty email until an admin enters one.
    if (email !== settings.contactEmail && (!email || !isValidEmail(email))) {
      validation.invalidEmail();
      return;
    }

    const taxPercent = Number(form.taxRatePercent);
    if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
      notify.error(t("management.taxInvalid"), t("management.taxRange"));
      return;
    }

    const logoUrl = form.receiptLogoUrl.trim();
    if (logoUrl && !/^https?:\/\/.+/i.test(logoUrl)) {
      notify.error(t("management.logoInvalid"), t("management.logoScheme"));
      return;
    }

    const patch = buildPatch(form, settings);
    if (!patch) return;

    updateSettings.mutate(patch, {
      onSuccess: () => validation.saved(t("management.settings")),
      onError: (err) => toastApiError(err, t("management.saveSettingsError")),
    });
  };

  if (isLoading || !form || !settings) {
    return (
      <div>
        <PageHeader title={t("management.settings")} description={t("management.settingsDesc")} />
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t("management.settings")}
        description={
          settings.updatedAt
            ? `${t("management.settingsDesc")} ${t("management.settingsUpdatedAt", { date: dateTime(settings.updatedAt, language, settings.businessTimeZone) })}`
            : t("management.settingsDesc")
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">{t("management.businessMode")}</CardTitle>
            <Badge variant="outline" className="text-[10px] uppercase">
              {isSingleLocation ? t("management.singleLocation") : t("management.multiLocation")}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("management.operationInfo")}</p>
            <div className="space-y-1.5">
              <Label>{t("management.operatingMode")}</Label>
              <Select
                value={preference}
                onValueChange={(v) => handleBusinessModeChange(v as BusinessMode)}
                disabled={updateSettings.isPending}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t("management.autoLocations", { count })}</SelectItem>
                  <SelectItem value="single">{t("management.singleOption")}</SelectItem>
                  <SelectItem value="multi">{t("management.multiOption")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{t("management.autoInfo")}</p>
            </div>
          </CardContent>
        </Card>

        <SettingsCard title={t("management.company")}>
          <div className="space-y-1.5">
            <Label htmlFor="business-name">{t("management.businessName")}</Label>
            <Input
              id="business-name"
              value={form.businessName}
              onChange={(e) => setForm((f) => (f ? { ...f, businessName: e.target.value } : f))}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-email">{t("management.contactEmail")}</Label>
            <Input
              id="contact-email"
              type="email"
              value={form.contactEmail}
              onChange={(e) => setForm((f) => (f ? { ...f, contactEmail: e.target.value } : f))}
              required
            />
          </div>
        </SettingsCard>

        <RegionalSettings form={form} onChange={(changes) => setForm({ ...form, ...changes })} />

        <SettingsCard title={t("management.tax")}>
          <div className="space-y-1.5">
            <Label htmlFor="tax-rate">{t("management.taxRate")}</Label>
            <Input
              id="tax-rate"
              type="number"
              min={0}
              max={100}
              step={0.01}
              value={form.taxRatePercent}
              onChange={(e) => setForm((f) => (f ? { ...f, taxRatePercent: e.target.value } : f))}
            />
            <p className="text-xs text-muted-foreground">{t("management.taxInfo")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tax-label">{t("management.taxLabel")}</Label>
            <Input
              id="tax-label"
              value={form.taxLabel}
              onChange={(e) => setForm((f) => (f ? { ...f, taxLabel: e.target.value } : f))}
            />
          </div>
        </SettingsCard>

        <SettingsCard title={t("management.receipts")}>
          <div className="space-y-1.5">
            <Label htmlFor="receipt-footer">{t("management.footer")}</Label>
            <Textarea
              id="receipt-footer"
              value={form.receiptFooter}
              onChange={(e) => setForm((f) => (f ? { ...f, receiptFooter: e.target.value } : f))}
              maxLength={500}
              rows={2}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="receipt-logo">{t("management.logoUrl")}</Label>
            <Input
              id="receipt-logo"
              type="url"
              placeholder="https://…"
              value={form.receiptLogoUrl}
              onChange={(e) => {
                setLogoPreviewError(false);
                setForm((f) => (f ? { ...f, receiptLogoUrl: e.target.value } : f));
              }}
            />
            <p className="text-xs text-muted-foreground">{t("management.logoHint")}</p>
            {form.receiptLogoUrl.trim() && !logoPreviewError ? (
              <img
                src={form.receiptLogoUrl.trim()}
                alt={t("management.logoPreview")}
                className="mt-2 h-12 max-w-full rounded border border-border object-contain"
                onError={() => setLogoPreviewError(true)}
              />
            ) : form.receiptLogoUrl.trim() && logoPreviewError ? (
              <p className="text-xs text-muted-foreground">{t("management.previewError")}</p>
            ) : null}
          </div>
        </SettingsCard>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">{t("management.integrations")}</CardTitle>
            <Badge variant="outline" className="text-[10px] uppercase">
              {t("management.planned")}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("management.integrationsInfo")}</p>
            <Button variant="outline" disabled>
              {t("management.connectProvider")}
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="sticky bottom-4 mt-6 flex justify-end">
        <Button onClick={handleSave} disabled={!dirty || updateSettings.isPending}>
          {updateSettings.isPending ? t("management.saving") : t("management.save")}
        </Button>
      </div>
    </div>
  );
}

function RegionalSettings({
  form,
  onChange,
}: {
  form: SettingsForm;
  onChange: (changes: Partial<SettingsForm>) => void;
}) {
  const { t, language } = useI18n();
  const currencies = useCurrencies();
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const names = useMemo(() => new Intl.DisplayNames(language, { type: "currency" }), [language]);
  const countries = useMemo(() => new Intl.DisplayNames(language, { type: "region" }), [language]);
  const zones = useMemo(
    () =>
      [
        ...new Set([
          "UTC",
          ...Intl.supportedValuesOf("timeZone"),
          ...(form.businessTimeZone ? [form.businessTimeZone] : []),
        ]),
      ].sort(),
    [form.businessTimeZone],
  );
  const currencyLabel = (code: string) => `${code} · ${names.of(code) ?? code}`;
  const suggested = form.businessCountry ? countryCurrencies[form.businessCountry] : undefined;
  return (
    <SettingsCard title={t("regional.settings")}>
      <div className="space-y-1.5">
        <Label htmlFor="business-country">{t("regional.country")}</Label>
        <Select
          value={form.businessCountry}
          onValueChange={(value: BusinessCountry) => onChange({ businessCountry: value })}
        >
          <SelectTrigger id="business-country">
            <SelectValue placeholder={t("regional.chooseCountry")} />
          </SelectTrigger>
          <SelectContent>
            {(["DE", "VE"] as const).map((code) => (
              <SelectItem key={code} value={code}>
                {countries.of(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="base-currency">{t("regional.currency")}</Label>
        <Popover open={currencyOpen} onOpenChange={setCurrencyOpen}>
          <PopoverTrigger asChild>
            <Button
              id="base-currency"
              variant="outline"
              className="w-full justify-start"
              disabled={!currencies.data?.length}
            >
              {form.baseCurrency ? currencyLabel(form.baseCurrency) : t("regional.chooseCurrency")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
            <Command label={t("regional.currency")}>
              <CommandInput
                aria-label={t("regional.searchCurrency")}
                placeholder={t("regional.searchCurrency")}
              />
              <CommandList>
                <CommandEmpty>{t("regional.noCurrencies")}</CommandEmpty>
                {currencies.data?.map(({ code }) => (
                  <CommandItem
                    key={code}
                    value={currencyLabel(code)}
                    onSelect={() => {
                      onChange({ baseCurrency: code });
                      setCurrencyOpen(false);
                    }}
                  >
                    {currencyLabel(code)}
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {currencies.isError && (
          <Button variant="link" onClick={() => currencies.refetch()}>
            {t("regional.currencyError")}
          </Button>
        )}
        {suggested &&
          suggested !== form.baseCurrency &&
          currencies.data?.some(({ code }) => code === suggested) && (
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => onChange({ baseCurrency: suggested })}
            >
              {t("regional.suggestion", { code: suggested })}
            </Button>
          )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="business-zone">{t("regional.zone")}</Label>
        <Select
          value={form.businessTimeZone}
          onValueChange={(businessTimeZone) => onChange({ businessTimeZone })}
        >
          <SelectTrigger id="business-zone">
            <SelectValue placeholder={t("regional.chooseZone")} />
          </SelectTrigger>
          <SelectContent>
            {zones.map((zone) => (
              <SelectItem key={zone} value={zone}>
                {zone}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor="sales-enabled">{t("regional.sales")}</Label>
        <Switch
          id="sales-enabled"
          checked={form.salesEnabled}
          onCheckedChange={(salesEnabled) => onChange({ salesEnabled })}
          aria-describedby="sales-info"
        />
      </div>
      <p id="sales-info" className="text-xs text-muted-foreground">
        {t("regional.salesInfo")}
      </p>
    </SettingsCard>
  );
}

function SettingsCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}
