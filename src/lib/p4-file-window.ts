import { invoke } from "@tauri-apps/api/core";
import type { FileDiff } from "@/types/diff";
import type { AppPrefs } from "@/types/git";
import type { P4Connection, P4FileSource } from "@/types/p4";

export type FileWindowDisplay = Pick<AppPrefs,
  "language" | "codeFontFamily" | "codeFontSize" | "diffSplit" | "diffCompact" | "diffIgnoreWhitespace">;

export type FileWindowTarget = { kind: "history"; path: string }
  | Extract<P4FileSource, { kind: "opened" | "revision" | "shelf" }>;

export interface PinnedDiffTarget {
  kind: "pinned";
  path: string;
  captions?: [string, string] | null;
}

function windowDisplay(prefs: FileWindowDisplay): FileWindowDisplay {
  const { language, codeFontFamily, codeFontSize, diffSplit, diffCompact, diffIgnoreWhitespace } = prefs;
  return { language, codeFontFamily, codeFontSize, diffSplit, diffCompact, diffIgnoreWhitespace };
}

export function openFileWindow(connection: P4Connection | null, target: FileWindowTarget, prefs: FileWindowDisplay): Promise<void> {
  return invoke("p4_open_file_window", { connection, target, display: windowDisplay(prefs) });
}

export function openPinnedDiffWindow({ connection, diff, captions, prefs }: {
  connection: P4Connection | null;
  diff: FileDiff;
  captions?: readonly [string, string];
  prefs: FileWindowDisplay;
}): Promise<void> {
  const { path, oldPath, lines, binary, truncated } = diff;
  const target: PinnedDiffTarget = { kind: "pinned", path, captions: captions ? [...captions] : null };
  return invoke("p4_open_file_window", {
    target,
    snapshot: { client: connection?.client ?? "", diff: { path, oldPath, lines, binary, truncated } },
    display: windowDisplay(prefs),
  });
}
