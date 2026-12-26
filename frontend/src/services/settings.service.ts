import type {
  MonetaryCurrency,
  TaxRate,
  WorkspaceSettings,
  WorkspaceSettingsUpdate,
} from "@/types";
import { apiGet, apiPatch, apiPost } from "./api";
import { queryOptions } from "@tanstack/react-query";

export const settingsService = {
  async get(): Promise<WorkspaceSettings> {
    return apiGet<WorkspaceSettings>("/settings");
  },

  async currencies(): Promise<MonetaryCurrency[]> {
    return apiGet<MonetaryCurrency[]>("/settings/currencies");
  },

  async addTaxRate(rate: TaxRate): Promise<void> {
    return apiPost<void>("/settings/tax-rates", rate);
  },

  async update(input: WorkspaceSettingsUpdate): Promise<WorkspaceSettings> {
    return apiPatch<WorkspaceSettings>("/settings", input);
  },
};

export const taxScheduleQuery = queryOptions({
  queryKey: ["settings", "tax-rates"],
  queryFn: () => apiGet<TaxRate[]>("/settings/tax-rates"),
});
