import { useRef, useState } from "react";
import { Loader2Icon, ShieldCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/i18n";
import { p4Api } from "@/lib/p4";
import type { P4Connection } from "@/types/p4";

export function P4LoginDialog({ connection, finish }: {
  connection: P4Connection;
  finish: (success: boolean) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState(false);
  const [failed, setFailed] = useState(false);
  const sending = useRef(false);
  const password = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);

  async function submit() {
    if (sending.current || !(challenge ? code.current?.value : password.current?.value)) return;
    sending.current = true;
    setBusy(true);
    setFailed(false);
    let verifying = challenge;
    try {
      if (!verifying) {
        const step = await p4Api.login(connection, password.current!.value, "");
        if (!password.current) return;
        password.current.value = "";
        if (step === "ready") return finish(true);
        if (step !== "codeRequired") return setFailed(true);
        verifying = true;
        setChallenge(true);
      }
      if (!code.current?.value) {
        code.current?.focus();
        return;
      }
      const result = await p4Api.login(connection, "", code.current.value);
      if (!code.current) return;
      code.current.value = "";
      if (result === "ready") finish(true);
      else setFailed(true);
    } catch {
      setFailed(true);
      if (code.current) code.current.value = "";
      if (verifying) code.current?.focus();
      else password.current?.select();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) finish(false); }}>
    <DialogContent className="sm:max-w-sm" showCloseButton={false}>
      <form className="grid gap-5" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldCheckIcon className="size-5 text-sky-400" />{t("p4.perforceLogin")}</DialogTitle>
          <DialogDescription className="break-all">{connection.user} @ {connection.port}</DialogDescription>
          <div className="break-all font-mono text-xs">{connection.client}</div>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="p4-password">{t("p4.password")}</Label>
          <Input ref={password} id="p4-password" type="password" autoComplete="off" autoFocus required disabled={challenge}
            placeholder={challenge ? t("p4.passwordAccepted") : undefined} readOnly={busy} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="p4-code">{t("p4.codeLabel")}</Label>
          <Input ref={code} id="p4-code" required={challenge} placeholder={challenge ? undefined : t("p4.ifRequired")}
            inputMode="numeric" type="password" autoComplete="one-time-code" pattern="[0-9]*" maxLength={32} readOnly={busy} />
        </div>
        {failed && <p role="alert" className="text-sm text-destructive">{t(challenge ? "p4.codeFailed" : "p4.signInFailed")}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => finish(false)}>{t("p4.cancel")}</Button>
          <Button type="submit" disabled={busy}>{busy && <Loader2Icon className="animate-spin" />}{t("p4.logIn")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
