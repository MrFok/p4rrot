import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { findChangelist, onWorkspaceAction, type JumpTarget } from "@/lib/p4-navigation";
import { p4Api } from "@/lib/p4";
import { useP4Pick } from "@/state/p4-context";

export function ChangelistJump({ onJump }: { onJump: (target: JumpTarget) => void }) {
  const { t } = useTranslation();
  const { connection, pending, selectChange, selectSubmitted, setView } = useP4Pick([
    "connection", "pending", "selectChange", "selectSubmitted", "setView",
  ]);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsubscribe = onWorkspaceAction("jump", () => {
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    });
    return () => {
      unsubscribe();
      request.current = -1;
    };
  }, []);

  async function jump() {
    if (!connection || !input.current) return;
    const token = ++request.current;
    setBusy(true);
    setError("");
    const target = await findChangelist(input.current.value, pending,
      id => p4Api.searchSubmitted(connection, "", "", id, null, 1, 1));
    if (token !== request.current) return;
    setBusy(false);
    if (typeof target === "string") {
      setError(t(`p4.${target}`));
      return;
    }
    if (target.view === "pending") selectChange(target.change.id);
    else void selectSubmitted(target.change.id);
    onJump(target);
    setView(target.view);
  }

  return (
    <form className="flex shrink-0 items-center gap-2 border-b px-2 py-1"
      onSubmit={event => { event.preventDefault(); void jump(); }}>
      <input ref={input} aria-label={t("p4.goChange")} aria-invalid={Boolean(error)}
        className="w-28 rounded border px-2 py-1 text-xs"
        onChange={() => { request.current++; setError(""); setBusy(false); }} />
      <Button type="submit" variant="ghost" size="xs" disabled={busy}>{t("p4.goChange")}</Button>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </form>
  );
}
