import { createContext } from "react";
import type { P4IntegrationInitial } from "@/types/p4-integration";
import type { P4Connection, P4StreamRequest } from "@/types/p4";
import type { WriteResult } from "./p4-write-results";

type Target<T> = T & { close: () => void };
export interface P4Dialogs {
  result: Target<WriteResult> | null;
  integration: Target<{ initial: P4IntegrationInitial }> | null;
  stream: Target<{ initial: Pick<P4StreamRequest, "mode" | "source"> | null }> | null;
  scan: Target<{ operation: "clean" | "reconcile"; scope?: string; key: string }> | null;
  switchStream: Target<{ target: string }> | null;
  update: Target<{ stream: string; disabled: boolean; apply: () => void }> | null;
  login: { connection: P4Connection; finish: (success: boolean) => void } | null;
}
export const P4DialogContext = createContext<P4Dialogs | null>(null);
