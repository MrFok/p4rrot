import { useEffect, useState } from "react";
import { readShortcuts, watchShortcuts } from "@/lib/p4-shortcuts";

export function useShortcutBindings() {
  const [bindings, setBindings] = useState(readShortcuts);
  useEffect(() => watchShortcuts(() => setBindings(readShortcuts())), []);
  return bindings;
}
