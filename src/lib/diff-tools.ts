import { invoke } from "@tauri-apps/api/core";
import { gitApi } from "@/lib/git";
import { errorCode } from "@/lib/native-error";
import { t } from "@/i18n";
import type { FileSource } from "@/types/git";
import type { P4Connection, P4FileSource } from "@/types/p4";

export type TextPair = { path: string; before: string; after: string };
export type DiffToolSource =
  | { kind: "git"; repoPath: string; source: FileSource }
  | { kind: "perforce"; connection: P4Connection; source: P4FileSource }
  | ({ kind: "text" } & TextPair);

export function openDiffEditor(source: DiffToolSource, line: number | null, editorId?: string) {
  return source.kind === "git"
    ? gitApi.openFileInEditor(source.repoPath, source.source, line)
    : invoke<void>("open_diff_document", { source, line, externalDiff: false, editorId });
}

export function openExternalDiff(source: DiffToolSource, fingerprint?: string, useP4Merge?: boolean) {
  if (source.kind === "git") return gitApi.openDifftool(source.repoPath, source.source);
  return invoke<void>("open_diff_document", { source, line: null, externalDiff: true, fingerprint, useP4Merge })
    .catch(reason => {
      if (source.kind === "perforce" && source.source.kind === "shelfWorkspace" && errorCode(reason) === "staleReview") {
        throw new Error(t("common.staleComparison"));
      }
      throw reason;
    });
}
