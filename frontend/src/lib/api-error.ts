import { apiReasonKey } from "@/lib/api-error-reasons";
import { captureApiError, type ApiErrorContext } from "@/lib/error-capture";
import { browserLanguage, uiMessage as t } from "@/lib/i18n/language";
import { notify } from "@/lib/notify";
import { isApiError, type ValidationIssue } from "@/services/api";

export const validationMessageKey = apiReasonKey;

const fieldLabels: Record<string, string> = {
  address: "errors.fieldAddress",
  category: "errors.fieldCategory",
  currency: "errors.fieldCurrency",
  email: "errors.fieldEmail",
  name: "errors.fieldName",
  password: "errors.fieldPassword",
  price: "errors.fieldPrice",
  priceCurrency: "errors.fieldCurrency",
  qty: "errors.fieldQuantity",
  quantity: "errors.fieldQuantity",
  sku: "errors.fieldSku",
  warehouseId: "errors.fieldWarehouse",
};

const statusReasons: Record<number, string> = {
  0: "common.networkHelp",
  400: "common.invalid",
  401: "common.signIn",
  403: "common.deniedHelp",
  404: "errors.requestUnavailable",
  405: "errors.requestUnsupported",
  408: "errors.requestTimedOut",
  409: "errors.requestConflict",
  410: "errors.requestUnavailable",
  412: "errors.requestConflict",
  413: "errors.requestTooLarge",
  415: "errors.requestFormat",
  422: "common.invalid",
  429: "common.rateHelp",
  500: "errors.serverFailure",
  502: "errors.serviceUnavailable",
  503: "errors.serviceUnavailable",
  504: "errors.requestTimedOut",
};

function validationIssueText({ field, reason }: ValidationIssue): string | undefined {
  if (reason === "body") return t("errors.requestBody");
  if (reason === "parameter") return t("errors.requestParameter");
  if (!field || !Object.hasOwn(fieldLabels, field)) return undefined;
  return t(`errors.field.${reason}`, { field: t(fieldLabels[field]) });
}

export function apiErrorReason(err: unknown): string {
  if (!isApiError(err)) return t("errors.unknownFailure");

  if (err.code === "INSUFFICIENT_STOCK" && err.params) {
    const numbers = new Intl.NumberFormat(browserLanguage(), { maximumFractionDigits: 3 });
    return t("common.stockShortfall", {
      requested: numbers.format(err.params.requested),
      available: numbers.format(err.params.available),
    });
  }

  if (
    err.code === "VALIDATION_FAILED" ||
    (!err.code && (err.status === 400 || err.status === 422))
  ) {
    const issues = err.validationIssues.map(validationIssueText).filter(Boolean);
    if (issues.length) return [...new Set(issues)].slice(0, 3).join(" ");
  }

  return t(
    apiReasonKey(err.code) ??
      statusReasons[err.status] ??
      (err.status >= 500 ? "errors.serverFailure" : "errors.unknownFailure"),
  );
}

export function toastApiError(
  err: unknown,
  fallback = t("common.request"),
  context?: ApiErrorContext,
): void {
  captureApiError(err, context);
  const reason = apiErrorReason(err);

  if (isApiError(err)) {
    if (err.status === 401 && !apiReasonKey(err.code)) {
      if (
        typeof window !== "undefined" &&
        !["/login", "/signup", "/confirm-email"].includes(window.location.pathname)
      ) {
        notify.warning(t("common.session"), reason);
      }
      return;
    }

    if (fallback === t("common.request")) {
      if (err.status === 403) fallback = t("common.denied");
      if (err.status === 429) fallback = t("common.rate");
      if (err.status === 0 && !err.code) fallback = t("common.network");
      if (err.code === "INSUFFICIENT_STOCK") fallback = t("common.stock");
    }
  }

  notify.error(fallback, reason);
}
