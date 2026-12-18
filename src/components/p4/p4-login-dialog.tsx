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
  const input = useRef<HTMLInputElement>(null);

  async function submit() {
    const field = input.current;
    if (sending.current || !field?.value) return;
    sending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const step = await p4Api.login(connection, challenge ? "" : field.value, challenge ? field.value : "");
      if (input.current !== field) return;
      field.value = "";
      if (step === "ready") finish(true);
      else if (!challenge && step === "codeRequired") setChallenge(true);
      else setFailed(true);
    } catch {
      if (input.current !== field) return;
      setFailed(true);
      if (challenge) field.value = "";
      field.focus();
      field.select();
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
        {challenge ? <div key="code" className="grid gap-2">
          <Label htmlFor="p4-code">{t("p4.codeLabel")}</Label>
          <Input ref={input} id="p4-code" type="password" autoComplete="one-time-code" autoFocus required
            inputMode="numeric" pattern="[0-9]*" maxLength={32} readOnly={busy} />
        </div> : <div key="password" className="grid gap-2">
          <Label htmlFor="p4-password">{t("p4.password")}</Label>
          <Input ref={input} id="p4-password" type="password" autoComplete="off" autoFocus required readOnly={busy} />
        </div>}
        {failed && <p role="alert" className="text-sm text-destructive">{t(challenge ? "p4.codeFailed" : "p4.signInFailed")}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => finish(false)}>{t("p4.cancel")}</Button>
          <Button type="submit" disabled={busy}>{busy && <Loader2Icon className="animate-spin" />}{t("p4.logIn")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
