import type { MessageKey } from "@/lib/i18n/catalog";
import { validationMessageKey } from "@/lib/api-error";
import { useI18n } from "@/hooks/use-i18n";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { createFileRoute, Link, useNavigate, Navigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import logoUrl from "@/assets/prodwatch-logo.png";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { checkBackendHealth } from "@/services/api";

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const { t } = useI18n();
  const { user, isLoading, login } = useCurrentUser();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [backendUnreachable, setBackendUnreachable] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void checkBackendHealth().then((healthy) => {
      if (!cancelled) setBackendUnreachable(!healthy);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const retryHealthCheck = async () => {
    setRechecking(true);
    const healthy = await checkBackendHealth();
    setRechecking(false);
    setBackendUnreachable(!healthy);
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="text-sm text-muted-foreground">{t("shop.loading")}</p>
      </div>
    );
  }

  if (user) return <Navigate to="/" />;

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("shop.requiredLogin");
      return;
    }
    if (e.currentTarget.querySelector<HTMLInputElement>("#email")?.validity.typeMismatch) {
      setError("shop.invalidEmail");
      return;
    }
    setError(null);
    setSubmitting(true);
    const result = await login(email, password);
    setSubmitting(false);
    if (!result.ok) {
      if (result.status === 0 || (result.status !== undefined && result.status >= 500)) {
        setError("shop.authUnavailable");
      } else if (result.status === 429) {
        setError("shop.authThrottled");
      } else if (result.status === 403) {
        setError("shop.authDenied");
      } else {
        setError(validationMessageKey(result.code) ?? "shop.loginError");
      }
      return;
    }
    navigate({ to: "/" });
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[10%] h-72 w-72 -translate-x-1/2 rounded-full opacity-80 blur-[1px]"
        style={{ background: "var(--gradient-sun)" }}
      />
      <div
        aria-hidden
        className="vw-grid pointer-events-none absolute inset-x-0 bottom-0 h-[55%]"
        style={{
          transform: "perspective(600px) rotateX(60deg)",
          transformOrigin: "center top",
          maskImage: "linear-gradient(to bottom, transparent 0%, black 35%, transparent 100%)",
        }}
      />
      <div
        className="vw-scanlines pointer-events-none absolute inset-0 opacity-[0.08]"
        aria-hidden
      />

      <div className="relative w-full max-w-md rounded-xl border border-border bg-card/80 p-6 backdrop-blur sm:p-8">
        <div className="mb-2 flex justify-end">
          <LanguageSwitch />
        </div>
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl bg-[oklch(0.92_0.01_20)] shadow-[var(--shadow-neon)] ring-1 ring-border">
            <img src={logoUrl} alt={t("shop.logo")} className="h-14 w-14 object-contain" />
          </div>
          <h1 className="font-display vw-text-glow mt-4 text-2xl font-semibold uppercase tracking-wide">
            {t("shop.login")}
          </h1>
          <p className="font-mono-retro mt-1 text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
            {t("shop.tagline")}
          </p>
        </div>

        <form noValidate className="space-y-4" onSubmit={onSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="email">{t("shop.email")}</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder={t("shop.loginEmailExample")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">{t("shop.password")}</Label>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              placeholder="â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t(error)}
            </div>
          )}
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? t("shop.loggingIn") : t("shop.login")}
          </Button>
          <Button type="button" variant="outline" className="w-full" asChild>
            <Link to="/signup">{t("shop.signup")}</Link>
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">{t("shop.adminNote")}</p>
      </div>

      <AlertDialog open={backendUnreachable}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="flex justify-end">
              <LanguageSwitch />
            </div>
            <AlertDialogTitle>{t("shop.connectionProblem")}</AlertDialogTitle>
            <AlertDialogDescription>{t("shop.connectionMessage")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              disabled={rechecking}
              onClick={(e) => {
                e.preventDefault();
                void retryHealthCheck();
              }}
            >
              {rechecking ? t("shop.checking") : t("shop.retry")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
