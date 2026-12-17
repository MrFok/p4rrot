import { workspaceApi } from "@/lib/workspace";
import { gitApi } from "@/lib/git";
import { p4Api } from "@/lib/p4";

function fulfilled<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

/** A missing executable must not prevent users from choosing its replacement. */
export async function loadSettingsData() {
  const results = await Promise.allSettled([
    workspaceApi.getPrefs(),
    gitApi.listTerminals(),
    gitApi.listEditors(),
    gitApi.listGuiTools(),
    p4Api.executables(),
  ] as const);
  return {
    prefs: fulfilled(results[0]),
    terminals: fulfilled(results[1]),
    editors: fulfilled(results[2]),
    guiTools: fulfilled(results[3]),
    p4Executables: fulfilled(results[4]),
    incomplete: results.some((result) => result.status === "rejected"),
  };
}
