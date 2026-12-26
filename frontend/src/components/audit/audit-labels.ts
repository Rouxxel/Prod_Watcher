import messages from "@/locales/en/management.json";
import { shortId } from "@/lib/format";
import type { AuditEntry } from "@/types";

const settingsFields: Record<string, string> = {
  businessName: "businessName",
  contactEmail: "contactEmail",
  taxRate: "fieldRate",
  taxLabel: "taxLabel",
  receiptFooter: "fieldFooter",
  receiptLogoUrl: "fieldLogo",
  businessMode: "businessMode",
  businessCountry: "businessCountry",
  baseCurrency: "baseCurrency",
  businessTimeZone: "businessTimeZone",
  salesEnabled: "salesEnabled",
};

export function auditLabel(
  prefix: "action" | "entity" | "role",
  code: string,
  t: (key: string) => string,
) {
  const key = "management." + prefix + "." + code;
  return Object.hasOwn(messages, key) ? t(key) : code;
}

export function auditActorLabel(entry: AuditEntry, t: (key: string) => string) {
  return (
    entry.userName?.trim() || (entry.userId ? shortId(entry.userId) : t("management.deletedActor"))
  );
}

export function auditLabels(entry: AuditEntry, t: (key: string) => string) {
  let details = entry.details?.trim() ?? "";
  if (details && entry.action === "SETTINGS_UPDATED") {
    details = details
      .split(", ")
      .map((field) =>
        Object.hasOwn(settingsFields, field) ? t("management." + settingsFields[field]) : field,
      )
      .join(", ");
  } else if (
    details &&
    (entry.action === "ROLE_CHANGED" || entry.action === "ROLE_STEPPED_DOWN_FROM_ADMIN")
  ) {
    const role = details.toLowerCase();
    if (Object.hasOwn(messages, "management.role." + role)) details = auditLabel("role", role, t);
  }

  return {
    action: auditLabel("action", entry.action, t),
    entity: auditLabel("entity", entry.entity, t),
    actor: auditActorLabel(entry, t),
    details,
  };
}
