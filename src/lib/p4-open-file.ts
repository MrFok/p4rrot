import { toast } from "sonner";
import { t } from "@/i18n";
import { gitApi } from "./git";
import { p4Api } from "./p4";
import { openDiffEditor } from "./diff-tools";
import type { P4Connection, P4FileSource } from "@/types/p4";

type FileTarget = Extract<P4FileSource, { kind: "opened" | "shelf" | "revision" }>;

export async function openP4File(connection: P4Connection | null, source: FileTarget) {
  if (!connection) return;
  try {
    if (source.kind !== "opened") {
      await openDiffEditor({ kind: "perforce", connection, source }, null);
      return;
    }
    const local = source.path.startsWith("//") ? (await p4Api.locate(connection, source.path)).local : source.path;
    if (!local) {
      toast.error(t("p4.thatPathIsNotInThisWorkspace"));
      return;
    }
    await gitApi.openInEditor(local);
  } catch {
    toast.error(t("p4.editorFailed"));
  }
}
