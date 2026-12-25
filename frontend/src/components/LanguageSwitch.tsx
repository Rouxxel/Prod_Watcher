import { Languages } from "lucide-react";
import { useI18n } from "@/hooks/use-i18n";

export function LanguageSwitch() {
  const { language, saving, setLanguage, t } = useI18n();
  return (
    <label className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus-within:ring-2 focus-within:ring-primary print:hidden">
      <Languages aria-hidden="true" className="size-4 text-primary" />
      <span className="sr-only">{t("common.language")}</span>
      <select
        disabled={saving}
        value={language}
        onChange={(event) => setLanguage(event.target.value === "es" ? "es" : "en")}
        className="cursor-pointer bg-background py-1 text-foreground outline-none"
      >
        <option value="en" lang="en">
          English
        </option>
        <option value="es" lang="es">
          Español
        </option>
      </select>
    </label>
  );
}
