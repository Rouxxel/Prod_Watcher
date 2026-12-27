import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/hooks/use-i18n";
import { useCurrentUser } from "@/hooks/use-current-user";
import { settingsService } from "@/services/settings.service";
import { toastApiError } from "@/lib/api-error";
import type { WorkspaceSettings, WorkspaceSettingsUpdate } from "@/types";

const DEFAULT_TAX_RATE = 0.16;
const DEFAULT_TAX_LABEL = "Tax";
const STALE_TIME_MS = 5 * 60 * 1000;

export const useSettings = (enabled = true) =>
  useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsService.get(),
    staleTime: STALE_TIME_MS,
    enabled,
  });

export const useCurrencies = (enabled = true) =>
  useQuery({
    queryKey: ["currencies"],
    queryFn: () => settingsService.currencies(),
    staleTime: Infinity,
    enabled,
  });

export const useUpdateSettings = () => {
  const qc = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    mutationFn: (input: WorkspaceSettingsUpdate) => settingsService.update(input),
    onSuccess: (settings) => qc.setQueryData(["settings"], settings),
    onError: (err, input) =>
      toastApiError(
        err,
        t(input.businessMode ? "management.modeError" : "management.saveSettingsError"),
      ),
  });
};

interface SettingsCtx {
  settings: WorkspaceSettings | undefined;
  isLoading: boolean;
  taxRate: number;
  taxLabel: string;
  receiptFooter: string | null;
  receiptLogoUrl: string | null;
  businessName: string;
  baseCurrency: string;
  businessTimeZone?: string;
  salesEnabled: boolean;
}

const Ctx = createContext<SettingsCtx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const { data: settings, isLoading } = useSettings(!!user);

  const value = useMemo<SettingsCtx>(
    () => ({
      settings,
      isLoading: !!user && isLoading,
      taxRate: settings?.taxRate ?? DEFAULT_TAX_RATE,
      taxLabel:
        settings?.taxLabel && settings.taxLabel !== DEFAULT_TAX_LABEL
          ? settings.taxLabel
          : t("common.tax"),
      receiptFooter: settings?.receiptFooter ?? null,
      receiptLogoUrl: settings?.receiptLogoUrl ?? null,
      businessName: settings?.businessName ?? "",
      baseCurrency: settings?.baseCurrency ?? "USD",
      businessTimeZone: settings?.businessTimeZone ?? undefined,
      salesEnabled: settings?.salesEnabled ?? true,
    }),
    [settings, isLoading, user, t],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettingsContext() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSettingsContext must be used within SettingsProvider");
  return ctx;
}

export { DEFAULT_TAX_RATE, DEFAULT_TAX_LABEL };
