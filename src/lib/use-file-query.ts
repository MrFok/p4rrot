import { useEffect, useRef, useState } from "react";

export function useFileQuery<T>(
  scope: string,
  query: string,
  run: (query: string, signal: AbortSignal) => Promise<T>,
  delay = 200,
) {
  const [result, setResult] = useState<{ scope: string; query: string; value: T | null } | null>(null);
  const runRef = useRef(run);
  const needle = query.trim();
  useEffect(() => {
    runRef.current = run;
  });

  useEffect(() => {
    if (!needle || !scope) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const value = await runRef.current(needle, controller.signal).catch(() => null);
      if (!controller.signal.aborted) setResult({ scope, query: needle, value });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setResult(null);
    };
  }, [needle, scope, delay]);

  const current = result?.query === needle && result.scope === scope;
  return {
    active: needle.length > 0,
    searching: needle.length > 0 && !current,
    result: current && result ? result.value : null,
  };
}
