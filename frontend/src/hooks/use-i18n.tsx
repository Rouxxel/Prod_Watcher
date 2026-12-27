import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { createTranslator, type Language } from "@/lib/i18n/catalog";
import { getAccessToken } from "@/lib/auth-token";
import { authService } from "@/services/auth.service";
import { apiErrorReason } from "@/lib/api-error";
import { notify } from "@/lib/notify";
import { LANGUAGE_COOKIE } from "@/lib/i18n/language";

type I18n = {
  language: Language;
  saving: boolean;
  applyLanguage: (language: Language) => void;
  setLanguage: (language: Language) => void;
  t: ReturnType<typeof createTranslator>;
};
const Context = createContext<I18n | undefined>(undefined);
export function LanguageProvider({
  initialLanguage,
  children,
}: {
  initialLanguage: Language;
  children: ReactNode;
}) {
  const [language, change] = useState(initialLanguage);
  const [saving, setSaving] = useState(false);
  const applyLanguage = useCallback((next: Language) => {
    document.cookie = `${LANGUAGE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    document.documentElement.lang = next;
    change(next);
  }, []);
  const setLanguage = useCallback(
    async (next: Language) => {
      applyLanguage(next);
      if (!getAccessToken()) return;
      setSaving(true);
      try {
        await authService.setLanguage(next);
      } catch (error) {
        notify.warning(createTranslator(next)("common.preferenceError"), apiErrorReason(error));
      } finally {
        setSaving(false);
      }
    },
    [applyLanguage],
  );
  const value = useMemo(
    () => ({ language, saving, applyLanguage, setLanguage, t: createTranslator(language) }),
    [language, saving, applyLanguage, setLanguage],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n() {
  const value = useContext(Context);
  if (!value) throw new Error("LanguageProvider is required");
  return value;
}
export function Message({ id }: { id: string }) {
  return useI18n().t(id);
}
