import { useI18n } from "@/hooks/use-i18n";
import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { notify, validation } from "@/lib/notify";
import type { User } from "@/types";

interface Props {
  user: User | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (newPassword: string) => void;
  pending?: boolean;
}

export function ResetPasswordDialog({ user, open, onOpenChange, onSubmit, pending }: Props) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    if (open) {
      setPassword("");
      setConfirm("");
    }
  }, [open, user?.id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("management.resetPassword")}</DialogTitle>
          <DialogDescription>
            {t("management.resetHint", { name: user?.name ?? t("management.thisUser") })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (password !== confirm) {
              notify.error(t("management.passwordMismatch"));
              return;
            }
            if (password.length < 8) {
              validation.passwordTooShort();
              return;
            }
            onSubmit(password);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="reset-password">{t("management.newPassword")}</Label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reset-confirm">{t("management.confirmPassword")}</Label>
            <PasswordInput
              id="reset-confirm"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("management.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("management.updatePassword")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
