import { createContext, useContext } from "react";
import type { AppPrefs } from "@/types/git";

type CodeFont = Pick<AppPrefs, "codeFontFamily" | "codeFontSize">;

export const CodeFontContext = createContext<CodeFont>({ codeFontFamily: "", codeFontSize: 12 });

export function codeFontStyle({ codeFontFamily, codeFontSize }: CodeFont) {
  const fallback = "var(--font-mono, monospace)";
  return {
    fontFamily: codeFontFamily ? `"${codeFontFamily}", ${fallback}` : fallback,
    fontSize: codeFontSize,
    lineHeight: `${codeFontSize + 8}px`,
  };
}

export function useCodeFont() {
  const prefs = useContext(CodeFontContext);
  return { style: codeFontStyle(prefs), rowHeight: prefs.codeFontSize + 8 };
}
