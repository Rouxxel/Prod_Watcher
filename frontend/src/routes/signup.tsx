import type { MessageKey } from "@/lib/i18n/catalog";
import { validationMessageKey } from "@/lib/api-error";
import { useI18n } from "@/hooks/use-i18n";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import logoUrl from "@/assets/prodwatch-logo.png";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { useCurrentUser } from "@/hooks/use-current-user";
import { isApiError } from "@/services/api";
import { authService } from "@/services/auth.service";

export const Route = createFileRoute("/signup")({
  component: SignupPage,
});

function SignupPage() {
  const { t } = useI18n();
  const { user, isLoading } = useCurrentUser();
  const [businessName, setBusinessName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [registered, setRegistered] = useState(false);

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
    if (!businessName.trim() || !name.trim() || !email.trim() || !password || !confirmPassword) {
      setError("shop.requiredSignup");
      return;
    }
    if (e.currentTarget.querySelector<HTMLInputElement>("#email")?.validity.typeMismatch) {
      setError("shop.invalidEmail");
      return;
    }
    setError(null);

    if (password !== confirmPassword) {
      setError("shop.passwordMismatch");
      return;
    }
    if (password.length < 8) {
      setError("shop.shortPassword");
      return;
    }

    setSubmitting(true);
    try {
      const availability = await authService.signupEmailAvailable(email);
      if (!availability.available) {
        setError("shop.emailInUse");
        return;
      }

      await authService.signup({
        businessName: businessName.trim(),
        name: name.trim(),
        email: email.trim(),
        password,
      });
      setRegistered(true);
    } catch (err) {
      if (isApiError(err) && (err.status === 0 || err.status >= 500)) {
        setError("shop.authUnavailable");
      } else if (isApiError(err) && err.status === 429) {
        setError("shop.authThrottled");
      } else if (isApiError(err) && err.status === 409) {
        setError("shop.emailInUse");
      } else {
        setError((isApiError(err) && validationMessageKey(err.code)) || "shop.signupFailed");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[10%] h-72 w-72 -translate-x-1/2 rounded-full opacity-80 blur-[1px]"
        style={{ background: "var(--gradient-sun)" }}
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
            {t("shop.signup")}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("shop.signupIntro")}</p>
        </div>

        {registered ? (
          <div className="space-y-4 text-center">
            <div className="rounded-md border border-border bg-background/50 px-4 py-3 text-sm text-foreground">
              {t("shop.signupSuccess")}
            </div>
            <Button asChild className="w-full">
              <Link to="/login">{t("shop.back")}</Link>
            </Button>
          </div>
        ) : (
          <>
            <form noValidate className="space-y-4" onSubmit={onSubmit}>
              <div className="space-y-1.5">
                <Label htmlFor="business-name">{t("shop.businessName")}</Label>
                <Input
                  id="business-name"
                  autoComplete="organization"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  maxLength={255}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="name">{t("shop.name")}</Label>
                <Input
                  id="name"
                  autoComplete="name"
                  placeholder={t("shop.nameExample")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">{t("shop.email")}</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder={t("shop.signupEmailExample")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">{t("shop.password")}</Label>
                <PasswordInput
                  id="password"
                  autoComplete="new-password"
                  placeholder="â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm-password">{t("shop.confirmPassword")}</Label>
                <PasswordInput
                  id="confirm-password"
                  autoComplete="new-password"
                  placeholder="â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
              {error && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {t(error)}
                </div>
              )}
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? t("shop.creating") : t("shop.createAdmin")}
              </Button>
            </form>

            <p className="mt-6 text-center text-sm text-muted-foreground">
              {t("shop.existingLogin")}{" "}
              <Link
                to="/login"
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                {t("shop.login")}
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
