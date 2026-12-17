import type { ReactNode } from "react";
import { useTranslation } from "@/i18n";
import type { P4StatusFlags } from "@/types/p4";
import {
  ArchiveIcon,
  KeyIcon,
  UsersIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  CircleMinusIcon,
  CirclePlusIcon,
  FileIcon,
  GitMergeIcon,
  LockIcon,
  PencilIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/icon-badge";

export function StatusBadges({ flags }: { flags: P4StatusFlags }) {
  const { t } = useTranslation();
  const badges = [
    [flags.stale, CircleAlertIcon, flags.haveRev === 0 ? "p4.status.notSynced" : "p4.status.notLatest", "text-status-warning"],
    [flags.openedForEdit, PencilIcon, "p4.status.edit", "text-status-edit"],
    [flags.conflict, TriangleAlertIcon, "p4.status.needsResolve", "text-status-warning"],
    [flags.otherOpen, UsersIcon, "p4.status.openedOther"],
    [flags.otherLock, LockIcon, "p4.status.lockedOther"],
    [flags.ourLock, KeyIcon, "p4.status.lockedByYou"],
    [flags.shelved, ArchiveIcon, "p4.shelved"],
  ] as const;
  return badges.map(([active, Icon, key, color]) => {
    if (!active) return null;
    const label = t(key);
    return <span key={key} role="img" aria-label={label} title={label}>
      <Icon aria-hidden className={cn("size-3", color)} />
    </span>;
  });
}

const labels = {
  stale: "p4.status.notLatest", conflict: "p4.status.needsResolve",
  other: "p4.status.openedOther", locked: "p4.status.lockedOther",
  edit: "p4.status.edit", clean: "p4.status.unchanged", add: "p4.status.add",
  delete: "p4.status.delete", integrate: "p4.status.integrate", local: "p4.status.local",
  current: "p4.status.current",
} as const;

const actions = {
  edit: { Icon: PencilIcon, color: "text-status-edit" },
  add: { Icon: CirclePlusIcon, color: "text-diff-add" },
  delete: { Icon: CircleMinusIcon, color: "text-diff-del" },
};

function actionMark(status?: string) {
  return status === "edit" || status === "add" || status === "delete" ? actions[status] : undefined;
}

type FileStatus = P4StatusFlags & { status?: string; detail?: string };

function displayStatus(file: FileStatus, action?: string) {
  const { status, detail } = file;
  if (!status) return action || (file.openedForEdit ? "edit" : undefined);
  if (status !== "stale" && status !== "conflict") return status;
  if (actionMark(action)) return action;
  if (file.openedForEdit ?? /^Checked out for edit$/m.test(detail ?? "")) return "edit";
  if (/^Marked for add$/m.test(detail ?? "")) return "add";
  if (/^Marked for delete$/m.test(detail ?? "")) return "delete";
  return status;
}

export function fileDecoration(file: FileStatus, action?: string) {
  const status = displayStatus(file, action);
  return {
    nameClassName: actionMark(status)?.color,
    icon: <FileStatusIcon status={status} haveRev={file.haveRev} openedForEdit={file.openedForEdit}
      stale={file.status === "stale" || file.stale} conflict={file.status === "conflict" || file.conflict}
      otherOpen={file.otherOpen} otherLock={file.otherLock} ourLock={file.ourLock} shelved={file.shelved} />,
  };
}

export function FileStatusIcon({ status, className, ...flags }: P4StatusFlags & { status?: string; className?: string }) {
  const { t } = useTranslation();
  const primary = status === "other" && flags.otherLock ? "locked" : status ?? "";
  const action = actionMark(primary);
  const mark = statusMark(primary);
  if (primary === "other") flags.otherOpen = false;
  if (primary === "locked") flags.otherLock = false;
  if (action || primary === "clean") flags.openedForEdit = false;
  if (primary === "stale" || primary === "conflict") flags[primary] = false;
  const label = primary === "stale" && flags.haveRev === 0 ? t("p4.status.notSynced")
    : Object.prototype.hasOwnProperty.call(labels, primary) ? t(labels[primary as keyof typeof labels]) : undefined;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      <span className={cn("relative inline-flex", action ? "size-4" : "size-3.5")} role={label ? "img" : undefined}
        aria-label={label} title={label}>
        {action ? <action.Icon aria-hidden className={cn("size-4", action.color)} strokeWidth={2.5} />
          : <FileIcon aria-hidden className={cn("size-3.5", mark?.iconClass ?? "text-muted-foreground")} />}
        {mark && <IconBadge>{mark.badge}</IconBadge>}
      </span>
      <StatusBadges flags={flags} />
    </span>
  );
}

function statusMark(status: string): { iconClass: string; badge: ReactNode } | null {
  if (status === "stale") {
    return { iconClass: "text-status-warning", badge: <CircleAlertIcon className="size-2.5 text-status-warning" /> };
  }
  if (status === "conflict") {
    return { iconClass: "text-status-warning", badge: <TriangleAlertIcon className="size-2.5 text-status-warning" /> };
  }
  if (status === "other") {
    return { iconClass: "text-destructive", badge: <UsersIcon className="size-2.5 text-destructive" /> };
  }
  if (status === "locked") {
    return { iconClass: "text-destructive", badge: <LockIcon className="size-2.5 text-destructive" /> };
  }
  if (status === "clean") {
    return { iconClass: "text-muted-foreground", badge: <CheckIcon className="size-2.5 text-muted-foreground" /> };
  }
  if (status === "integrate") {
    return { iconClass: "text-diff-hunk", badge: <GitMergeIcon className="size-2.5 text-diff-hunk" /> };
  }
  if (status === "local") {
    return { iconClass: "text-muted-foreground", badge: <CircleHelpIcon className="size-2.5 text-muted-foreground" /> };
  }
  return null;
}
