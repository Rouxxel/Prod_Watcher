import type { AuditEntry } from "@/types";
import { apiGet } from "./api";

export type AuditFilters = {
  action?: string;
  entity?: string;
  userId?: string;
  fromDay?: string;
  toDay?: string;
};

export const auditService = {
  async list(filters: AuditFilters): Promise<AuditEntry[]> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    const path = params.size ? `/audit?${params}` : "/audit";
    const rows = await apiGet<AuditEntry[] | null>(path);
    if (!rows?.length) return [];
    return [...rows].sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
  },
};
