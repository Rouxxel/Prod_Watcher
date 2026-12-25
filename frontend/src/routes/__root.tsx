import { createTranslator } from "@/lib/i18n/catalog";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { LanguageProvider, useI18n } from "@/hooks/use-i18n";
import { preferredLanguage } from "@/lib/i18n/language";
import { LanguageSwitch } from "@/components/LanguageSwitch";
const initialLanguage = createIsomorphicFn()
  .server(() => preferredLanguage(getRequestHeader("cookie"), getRequestHeader("accept-language")))
  .client(() => preferredLanguage(document.cookie, navigator.languages.join(",")));
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";

import appCss from "../styles.css?url";
import faviconUrl from "../assets/prodwatch-logo.png?url";
import { Toaster } from "@/components/ui/sonner";
import { CurrentUserProvider } from "@/hooks/use-current-user";
import { CartProvider } from "@/hooks/use-cart";
import { BusinessModeProvider } from "@/hooks/use-business-mode";
import { SettingsProvider } from "@/hooks/use-settings";
import { AppModeProvider } from "@/hooks/use-app-mode";

function NotFoundComponent() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t("common.notFound")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("common.notFoundHelp")}</p>
        <LanguageSwitch />
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("common.home")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  const { t } = useI18n();
  console.error(error);
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight">{t("common.error")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("common.errorHelp")}</p>
        <LanguageSwitch />
        <div className="mt-6 flex justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: () => initialLanguage(),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "ProdWatch" },
      {
        name: "description",
        content: createTranslator(loaderData ?? "en")("common.description"),
      },
      { name: "theme-color", content: "#1a0a0d" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: faviconUrl },
      { rel: "apple-touch-icon", href: faviconUrl },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  const language = Route.useLoaderData() ?? "en";
  return (
    <LanguageProvider initialLanguage={language}>
      <Document>{children}</Document>
    </LanguageProvider>
  );
}
function Document({ children }: { children: React.ReactNode }) {
  const { language } = useI18n();
  return (
    <html lang={language} className="dark">
      <head>
        <HeadContent />
      </head>
      <body className="bg-background text-foreground antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <QueryClientProvider client={queryClient}>
      <CurrentUserProvider>
        <AppModeProvider>
          <BusinessModeProvider>
            <SettingsProvider>
              <CartProvider>
                <Outlet />
                <Toaster richColors position="top-right" />
              </CartProvider>
            </SettingsProvider>
          </BusinessModeProvider>
        </AppModeProvider>
      </CurrentUserProvider>
    </QueryClientProvider>
  );
}
