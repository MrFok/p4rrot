import { useLayoutEffect, useRef } from "react";
import { isEditableTarget, matchesCombo, shortcutCombos } from "@/lib/shortcuts";
import { useShortcutBindings } from "@/state/use-shortcut-bindings";

let activePane: { current: () => void } | null = null;
let commandCenterMounted = false;

function runDiff() {
  activePane?.current();
}

export function useDiffCommand() {
  useLayoutEffect(() => {
    commandCenterMounted = true;
    return () => { commandCenterMounted = false; };
  }, []);
  return runDiff;
}

export function useDiffShortcut(onDiff: () => void) {
  const pane = useRef(onDiff);
  const bindings = useShortcutBindings();
  useLayoutEffect(() => { pane.current = onDiff; }, [onDiff]);
  useLayoutEffect(() => () => {
    if (activePane === pane) activePane = null;
  }, []);

  useLayoutEffect(() => {
    const combos = shortcutCombos(bindings, "diff");
    function onKeyDown(event: KeyboardEvent) {
      if (commandCenterMounted || activePane !== pane || event.defaultPrevented) return;
      if (!combos.some(combo => matchesCombo(event, combo))) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)
        || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], dialog[open]')) return;
      event.preventDefault();
      if (!event.repeat) runDiff();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bindings]);

  function activate() {
    activePane = pane;
  }
  return { onPointerDownCapture: activate, onFocusCapture: activate, onClickCapture: activate };
}
