import { browserLanguage, uiMessage as t } from "@/lib/i18n/language";
import { captureApiError, type ApiErrorContext } from "@/lib/error-capture";
import { notify, validation } from "@/lib/notify";
import { isApiError } from "@/services/api";

export function validationMessageKey(code?: string) {
  switch (code) {
    case "OPERATION_KEY_CONFLICT":
      return "common.conflictHelp";
    case "INVALID_EMAIL":
      return "common.emailHelp";
    case "INVALID_QUANTITY":
      return "common.quantityHelp";
    case "INVALID_SKU":
      return "common.checkSku";
    case "SKU_ALREADY_EXISTS":
      return "stock.products.skuTaken";
    case "VALIDATION_FAILED":
      return "common.invalid";
  }
}

export function toastApiError(
  err: unknown,
  fallback = t("common.request"),
  context?: ApiErrorContext,
): void {
  captureApiError(err, context);

  if (isApiError(err)) {
    if (err.status === 401) {
      if (typeof window !== "undefined") {
        const path = window.location.pathname;
        if (path !== "/login" && path !== "/signup" && path !== "/confirm-email") {
          notify.warning(t("common.session"), t("common.signIn"));
        }
      }
      return;
    }
    if (err.status === 403) {
      validation.unauthorized();
      return;
    }
    if (err.status === 409 && err.code === "INSUFFICIENT_STOCK") {
      const numbers = new Intl.NumberFormat(browserLanguage(), { maximumFractionDigits: 3 });
      notify.error(
        t("common.stock"),
        err.params
          ? t("common.stockShortfall", {
              requested: numbers.format(err.params.requested),
              available: numbers.format(err.params.available),
            })
          : t("common.conflictHelp"),
      );
      return;
    }
    if (err.status === 429) {
      validation.rateLimit();
      return;
    }
    if (err.status === 0) {
      validation.networkError();
      return;
    }
    const key =
      validationMessageKey(err.code) ??
      (err.status === 400 || err.status === 422 ? "common.invalid" : "common.failed");
    notify.error(fallback, t(key));
    return;
  }

  notify.error(fallback, t("common.failed"));
}
