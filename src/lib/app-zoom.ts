import { isComposingKey, isPlatformModifier } from "./shortcuts";

const storageKey = "p4rrot.zoomPercent";
const levels = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 175, 200];

function savedZoom() {
  try {
    const percent = Number(localStorage.getItem(storageKey));
    if (levels.includes(percent)) return percent;
  } catch {
    // Storage may be unavailable in a restricted WebView.
  }
  return 100;
}

export function installAppZoom(setZoom: (factor: number) => Promise<void>) {
  let percent = savedZoom();
  function apply(next: number) {
    percent = next;
    void setZoom(next / 100).catch(error => console.error("Could not scale the window", error));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || isComposingKey(event) || !isPlatformModifier(event)) return;
    const direction = event.key === "+" || event.key === "=" ? 1 : event.key === "-" || event.key === "_" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const next = levels[levels.indexOf(percent) + direction];
    if (next === undefined) return;
    apply(next);
    try {
      localStorage.setItem(storageKey, String(next));
    } catch {
      // Keep zoom usable for this window even without persistence.
    }
  }

  function onStorage(event: StorageEvent) {
    if (event.key === storageKey) apply(savedZoom());
  }

  if (percent !== 100) apply(percent);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("storage", onStorage);
  };
}
