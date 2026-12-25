import { uiMessage as t, browserLanguage } from "@/lib/i18n/language";
import { captureApiError, type ApiErrorContext } from "@/lib/error-capture";
import { notify, validation } from "@/lib/notify";
import { isApiError } from "@/services/api";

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
    if (err.status === 409) {
      notify.error(
        t("common.stock"),
        browserLanguage() === "es" ? t("common.conflictHelp") : err.message,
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
    notify.error(
      fallback,
      browserLanguage() === "es"
        ? t(err.status === 400 || err.status === 422 ? "common.invalid" : "common.failed")
        : err.message,
    );
    return;
  }

  if (err instanceof Error && err.message) {
    notify.error(fallback, browserLanguage() === "es" ? t("common.failed") : err.message);
    return;
  }

  notify.error(fallback);
}
