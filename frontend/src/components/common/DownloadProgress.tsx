import { LoaderCircle } from "lucide-react";
import { useI18n } from "@/hooks/use-i18n";

export function DownloadProgress() {
  const { t } = useI18n();
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      {t("common.preparingDownload")}
    </span>
  );
}
