import { useId, useRef, useState, type ComponentProps } from "react";
import { Loader2Icon } from "lucide-react";
import { ChangeBadge } from "@/components/p4/change-badge";
import { ChangeJobs, useChangeJobs } from "@/components/p4/p4-change-jobs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "react-i18next";
import type { P4Connection, P4JobEdit } from "@/types/p4";

export type ChangeDialogRequest = {
  id: string;
  description: string;
  savedDescription?: string;
  connection?: P4Connection | null;
  mode: "edit" | "submit" | "submitShelf";
};

export function P4ChangeDialog({
  request,
  openedCount,
  openedStream = false,
  shelved = false,
  conflict = false,
  onManageShelf,
  available,
  busy,
  onConfirm,
  onClose,
  onCloseAutoFocus,
}: {
  request: ChangeDialogRequest;
  openedCount: number;
  openedStream?: boolean;
  shelved?: boolean;
  conflict?: boolean;
  onManageShelf?: () => void;
  available: boolean;
  busy: boolean;
  onConfirm: (description: string, jobs?: P4JobEdit) => Promise<boolean>;
  onClose: () => void;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}) {
  const { t } = useTranslation();
  const descriptionId = useId();
  const connection = request.id === "default" ? null : request.connection;
  const jobs = useChangeJobs(connection, request.id);
  const [text, setDescription] = useState<string | null>(null);
  const localDraft = request.savedDescription !== undefined && request.description !== request.savedDescription;
  const stale = localDraft && jobs.draft && jobs.draft.description !== request.savedDescription;
  const description = text ?? (localDraft ? request.description : jobs.draft?.description ?? request.description);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);
  const submitting = request.mode !== "edit";
  const submittingShelf = request.mode === "submitShelf";
  const blocked = busy || working;
  const canConfirm = available && (!connection || !!jobs.draft) && !stale && (submittingShelf ? shelved && openedCount === 0 && !openedStream : !submitting || (openedCount > 0 || openedStream) && !shelved) && !!description.trim();

  async function confirm() {
    if (blocked || running.current || !canConfirm) return;
    running.current = true;
    setWorking(true);
    setFailed(false);
    try {
      const saved = jobs.draft
        ? await onConfirm(description, { fingerprint: jobs.draft.fingerprint, links: jobs.draft.links })
        : await onConfirm(description);
      if (saved) {
        jobs.savePreference();
        onClose();
      } else setFailed(true);
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !running.current && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" showCloseButton={!working} onCloseAutoFocus={onCloseAutoFocus}>
        <form className="grid min-w-0 grid-cols-1 gap-4" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <DialogHeader>
            <DialogTitle>{t(submittingShelf ? "p4.submitShelf" : submitting ? "p4.changeDialog.submitTitle" : "p4.changeDialog.editTitle")}</DialogTitle>
            <DialogDescription>
              {t(submittingShelf ? "p4.changeDialog.submitShelfDescription" : submitting ? openedStream ? "p4.streamWork.submitHint" : "p4.changeDialog.submitDescription" : request.id === "default" ? "p4.changeDialog.defaultDescription" : "p4.changeDialog.editDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ChangeBadge id={request.id} opened={openedCount > 0 || openedStream} shelved={shelved} conflict={conflict} />
            <span>{t("p4.changeDialog.openedFiles", { count: openedCount })}{openedStream ? ` · ${t("p4.streamWork.title")}` : ""}</span>
          </div>
          <div className="grid gap-2">
            <label htmlFor={descriptionId} className="text-sm font-medium">{t("p4.description")}</label>
            <Textarea
              id={descriptionId}
              autoFocus
              className="min-h-32 max-h-64 [@media(max-height:700px)]:min-h-16"
              value={description}
              disabled={blocked}
              readOnly={!!connection && !jobs.draft}
              onChange={(event) => { setDescription(event.target.value); setFailed(false); }}
            />
          </div>
          {connection && (jobs.failed || stale
            ? <p role="alert" className="text-xs text-destructive">{t(stale ? "p4.jobs.stale" : "p4.jobs.loadFailed")}</p>
            : jobs.draft
              ? <ChangeJobs connection={connection} draft={jobs.draft} onChange={jobs.setDraft} disabled={blocked} />
              : <p role="status" className="text-xs text-muted-foreground">{t("p4.jobs.loading")}</p>)}
          {submitting && !submittingShelf && shelved ? <div className="grid gap-2"><p role="alert" className="text-xs text-muted-foreground">{t("p4.changeDialog.shelvedSubmit")}</p>{onManageShelf ? <Button variant="outline" size="sm" className="justify-self-start" disabled={blocked} onClick={onManageShelf}>{t("p4.deleteShelf")}</Button> : null}</div> : null}
          {submittingShelf && (openedCount > 0 || openedStream) ? <p role="alert" className="text-xs text-muted-foreground">{t("p4.changeDialog.submitShelfOpened")}</p> : null}
          {!available ? <p role="alert" className="text-sm text-destructive">{t("p4.changeDialog.unavailable")}</p> : null}
          {failed ? <p role="alert" className="text-sm text-destructive">{t("p4.changeDialog.failed")}</p> : null}
          <DialogFooter className="sticky -bottom-4 z-10 bg-popover">
            <Button variant="outline" disabled={working} onClick={onClose}>{t("p4.cancel")}</Button>
            <Button type="submit" disabled={blocked || !canConfirm}>
              {working ? <Loader2Icon className="animate-spin" /> : null}
              {t(working ? submitting ? "p4.submitting" : "p4.savingChangelist" : submittingShelf ? "p4.submitShelf" : submitting ? "p4.submitChangelist" : "p4.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
