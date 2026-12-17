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
  FileIcon,
  GitMergeIcon,
  LockIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/icon-badge";

export function StatusBadges({ flags }: { flags: P4StatusFlags }) {
  const { t } = useTranslation();
  const badges = [
    [flags.stale, CircleAlertIcon, flags.haveRev === 0 ? "p4.status.notSynced" : "p4.status.notLatest"],
    [flags.openedForEdit, PencilIcon, "p4.status.edit"],
    [flags.conflict, TriangleAlertIcon, "p4.status.needsResolve"],
    [flags.otherOpen, UsersIcon, "p4.status.openedOther"],
    [flags.otherLock, LockIcon, "p4.status.lockedOther"],
    [flags.ourLock, KeyIcon, "p4.status.lockedByYou"],
    [flags.shelved, ArchiveIcon, "p4.shelved"],
  ] as const;
  return badges.map(([active, Icon, key]) => {
    if (!active) return null;
    const label = t(key);
    return <span key={key} role="img" aria-label={label} title={label}><Icon className={cn("size-3", key === "p4.status.edit" && "text-status-edit")} /></span>;
  });
}

const labels = {
  stale: "p4.status.notLatest", conflict: "p4.status.needsResolve",
  other: "p4.status.openedOther", locked: "p4.status.lockedOther",
  edit: "p4.status.edit", clean: "p4.status.unchanged", add: "p4.status.add",
  delete: "p4.status.delete", integrate: "p4.status.integrate", local: "p4.status.local",
  current: "p4.status.current",
} as const;

export function FileStatusIcon({ status, className, ...flags }: P4StatusFlags & { status?: string; className?: string }) {
  const { t } = useTranslation();
  const primary = status === "other" && flags.otherLock ? "locked" : status ?? "";
  const mark = statusMark(primary);
  if (primary === "other") flags.otherOpen = false;
  if (primary === "locked") flags.otherLock = false;
  if (primary === "edit" || primary === "clean") flags.openedForEdit = false;
  if (primary === "stale" || primary === "conflict") flags[primary] = false;
  const label = primary === "stale" && flags.haveRev === 0 ? t("p4.status.notSynced")
    : Object.prototype.hasOwnProperty.call(labels, primary) ? t(labels[primary as keyof typeof labels]) : undefined;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      <span className="relative inline-flex size-3.5" role={label ? "img" : undefined}
        aria-label={label} title={label}>
        <FileIcon className={cn("size-3.5", mark?.iconClass ?? "text-muted-foreground")} />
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
  if (status === "edit") {
    return { iconClass: "text-status-edit", badge: <PencilIcon className="size-2.5 text-status-edit" strokeWidth={2.5} /> };
  }
  if (status === "clean") {
    return { iconClass: "text-muted-foreground", badge: <CheckIcon className="size-2.5 text-muted-foreground" /> };
  }
  if (status === "add") {
    return { iconClass: "text-diff-add", badge: <PlusIcon className="size-2.5 text-diff-add" /> };
  }
  if (status === "delete") {
    return { iconClass: "text-diff-del", badge: <MinusIcon className="size-2.5 text-diff-del" /> };
  }
  if (status === "integrate") {
    return { iconClass: "text-diff-hunk", badge: <GitMergeIcon className="size-2.5 text-diff-hunk" /> };
  }
  if (status === "local") {
    return { iconClass: "text-muted-foreground", badge: <CircleHelpIcon className="size-2.5 text-muted-foreground" /> };
  }
  return null;
}
