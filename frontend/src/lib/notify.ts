import { uiMessage as t } from "@/lib/i18n/language";
import { toast } from "sonner";

/**
 * Centralized notification helpers — vaporwave-themed popups
 * for errors, validation, and confirmations across the app.
 */

export const notify = {
  success: (message: string, description?: string) => toast.success(message, { description }),
  error: (message: string, description?: string) => toast.error(message, { description }),
  info: (message: string, description?: string) => toast(message, { description }),
  warning: (message: string, description?: string) => toast.warning(message, { description }),
};

// Common validation popups
export const validation = {
  invalidEmail: () => notify.error(t("common.email"), t("common.emailHelp")),
  requiredField: (field: string) =>
    notify.error(t("common.missing"), t("common.required", { field })),
  invalidQuantity: () => notify.error(t("common.quantity"), t("common.quantityHelp")),
  quantityExceedsStock: (available: number) =>
    notify.error(t("common.stock"), t("common.stockHelp", { available })),
  invalidPrice: () => notify.error(t("common.price"), t("common.priceHelp")),
  passwordTooShort: (min = 8) =>
    notify.error(t("common.password"), t("common.passwordHelp", { min })),
  networkError: () => notify.error(t("common.network"), t("common.networkHelp")),
  rateLimit: () => notify.error(t("common.rate"), t("common.rateHelp")),
  unauthorized: () => notify.error(t("common.denied"), t("common.deniedHelp")),
  saved: (entity = t("common.changed")) => notify.success(t("common.saved", { entity })),
  deleted: (entity = t("common.item")) => notify.success(t("common.deleted", { entity })),
};
// Simple email validator helper
export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
