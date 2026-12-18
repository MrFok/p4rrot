import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "@/i18n";
import { findChangelist, onWorkspaceAction, type JumpTarget } from "@/lib/p4-navigation";
import { p4Api } from "@/lib/p4";
import { isComposingKey } from "@/lib/shortcuts";
import { useP4Pick } from "@/state/p4-context";

export function useChangelistJump(onJump?: (target: JumpTarget) => void) {
  const { t } = useTranslation();
  const { connection, pending, selectChange, selectSubmitted, setView } = useP4Pick([
    "connection", "pending", "selectChange", "selectSubmitted", "setView",
  ]);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [searchText, setSearchText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const term = searchText.trim();
  const id = /^(?:#|CL +)([1-9]\d*)$/i.exec(term)?.[1];
  const hint = t("p4.changeSearch.hint");

  const setQuery = useCallback((value: string) => {
    request.current++;
    setSearchText(value);
    setError("");
    setBusy(false);
  }, []);

  useLayoutEffect(() => () => { request.current++; }, [connection]);

  useEffect(() => {
    let frame = 0;
    const unsubscribe = onWorkspaceAction("jump", () => {
      setQuery("#");
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.setSelectionRange(1, 1);
      });
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [setQuery]);

  async function jump() {
    if (!connection || !id || busy) return;
    const token = ++request.current;
    setBusy(true);
    setError("");
    const target = await findChangelist(id, pending,
      changeId => p4Api.searchSubmitted(connection, "", "", changeId, null, 1, 1));
    if (token !== request.current) return;
    if (typeof target === "string") {
      setBusy(false);
      setError(target === "invalidChange" ? hint : t(`p4.${target}`));
      return;
    }
    if (target.view === "pending") selectChange(target.change.id);
    else void selectSubmitted(target.change.id);
    setQuery("");
    onJump?.(target);
    setView(target.view);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!id || event.key !== "Enter" || isComposingKey(event.nativeEvent) || event.repeat ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    void jump();
  }

  const message = id ? t("p4.changeSearch.result", { id }) : term === "#" ? hint : "";
  return {
    searchText, setQuery,
    query: id || term === "#" ? "" : searchText,
    inputProps: {
      ref: input, onKeyDown, title: hint, "aria-description": hint,
      "aria-invalid": Boolean(error), "aria-busy": busy,
    },
    feedback: error ? <p role="alert" className="px-2 py-1 text-xs text-destructive">{error}</p>
      : message ? <p role="status" className="px-2 py-1 text-xs break-all text-muted-foreground">
        {busy ? t("p4.searchingChangelists") : message}
      </p> : null,
  };
}
