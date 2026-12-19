import { useEffect, useId, useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from "react";
import { Loader2Icon, Trash2Icon } from "lucide-react";
import { InlineReview } from "./p4-presubmit-review-dialog";
import { ChangeContents, type ChangeContentsProps } from "./p4-change-contents";
import { ChangeBadge } from "@/components/p4/change-badge";
import { ChangeJobs, refreshJobDraft, useChangeJobs, type JobDraft } from "@/components/p4/p4-change-jobs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { HoverTip } from "@/components/ui/tooltip";
import { useTranslation } from "react-i18next";
import type { P4Connection, P4JobEdit, SubmitSelection } from "@/types/p4";

export type ChangeDialogRequest = {
  id: string;
  description: string;
  savedDescription?: string;
  connection?: P4Connection | null;
  mode: "edit" | "submit" | "submitShelf";
};

export type ChangeDraft = { request: ChangeDialogRequest; text?: string; jobs?: JobDraft; selection?: SubmitSelection };

function hasLocalDescription(request: ChangeDialogRequest) {
  return request.savedDescription !== undefined && request.description !== request.savedDescription;
}

export function hasUnsavedChange({ request, text, jobs }: ChangeDraft) {
  const saved = jobs?.description ?? request.savedDescription ?? request.description;
  const edited = text ?? (hasLocalDescription(request) ? request.description : saved);
  if (edited !== saved) return true;
  if (!jobs) return false;
  if (jobs.preference !== jobs.savedPreference || jobs.links.length !== jobs.originalLinks.length) return true;
  const original = new Map(jobs.originalLinks.map(link => [link.id, link.status]));
  return jobs.links.some(link => original.get(link.id) !== link.status);
}

export function P4ChangeDialog({
  request,
  change,
  shelf,
  loadShelf,
  openedCount,
  openedStream = false,
  shelved = false,
  conflict = false,
  onManageShelf,
  available,
  busy,
  onConfirm,
  onSubmitFiles,
  expanded,
  onCollapse,
  onClose,
  onCloseAutoFocus,
  draft,
  onDraft,
  retryRef,
}: ChangeContentsProps & {
  request: ChangeDialogRequest;
  openedCount: number;
  openedStream?: boolean;
  shelved?: boolean;
  conflict?: boolean;
  onManageShelf?: () => void;
  available: boolean;
  busy: boolean;
  onConfirm: (description: string, jobs?: P4JobEdit) => Promise<boolean>;
  onSubmitFiles?: (description: string, jobs: P4JobEdit | undefined, selection: SubmitSelection) => Promise<boolean>;
  expanded?: boolean;
  onCollapse?: () => void;
  onClose: () => void;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
  draft?: ChangeDraft;
  onDraft?: (next: ChangeDraft) => void;
  retryRef?: Ref<() => void>;
}) {
  const { t } = useTranslation();
  const descriptionId = useId();
  const connection = request.id === "default" ? null : request.connection;
  const jobs = useChangeJobs(connection, request.id, draft?.jobs);
  useImperativeHandle(retryRef, () => jobs.retry);
  const [text, setDescription] = useState<string | null>(draft?.text ?? null);
  const localDraft = hasLocalDescription(request);
  const stale = localDraft && jobs.draft && jobs.draft.description !== request.savedDescription;
  const description = text ?? (localDraft ? request.description : jobs.draft?.description ?? request.description);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshError, setRefreshError] = useState<"stale" | "failed" | null>(null);
  const running = useRef(false);
  const refresh = useRef<ChangeDialogRequest | null>(null);
  useEffect(() => () => { refresh.current = null; }, [request]);
  const submittingShelf = request.mode === "submitShelf";
  const submitting = request.mode !== "edit" || !!onSubmitFiles;
  const inline = draft && !expanded;
  const blocked = busy || working;
  const opened = change?.files.filter(file => !file.shelved) ?? [];
  const paths = opened.map(file => file.depotPath);
  const snapshot = { expectedPaths: paths, expectedActions: opened.map(file => file.action), expectedStream: change?.stream?.path };
  const shelfPaths = shelf?.status === "ready" ? shelf.detail.files.map(file => file.depotPath) : undefined;
  const [selection, setSelection] = useState<SubmitSelection>(() => draft?.selection ?? {
    selectedPaths: paths, ...snapshot,
  });
  const partial = !!onSubmitFiles && selection.selectedPaths.length > 0 && selection.selectedPaths.length < paths.length;
  const restricted = partial && (openedStream || change?.files.some(file => file.action.startsWith("move/")));
  const needsConsent = partial && !restricted && request.id !== "default";
  const reviewPaths = shelved && !openedCount && !openedStream ? shelfPaths : selection.selectedPaths;
  const checked = new Set(selection.selectedPaths);
  const expected = new Map(selection.expectedPaths.map((path, i) => [path, selection.expectedActions[i]]));
  const changed = !!onSubmitFiles && (refreshError !== null || change?.stream?.path !== selection.expectedStream ||
    paths.length !== expected.size || opened.some(file => expected.get(file.depotPath) !== file.action));
  const ready = available && !changed && (!connection || !!jobs.draft) && !stale && !!description.trim();
  const canSubmit = ready && (submittingShelf
    ? shelved && !openedCount && !openedStream && (!change || (shelf?.status === "ready" && !!shelf.detail.shelfFingerprint))
    : !shelved && !restricted && (!needsConsent || selection.moveUncheckedToDefault) && ((openedStream && !openedCount) || (onSubmitFiles ? checked.size : openedCount) > 0));

  function updateSelection(selectedPaths: string[], moveUncheckedToDefault = false, jobDraft = jobs.draft) {
    const next = { selectedPaths, ...snapshot, moveUncheckedToDefault };
    setSelection(next);
    onDraft?.({ request, text: text ?? undefined, jobs: jobDraft ?? undefined, selection: next });
  }

  async function updateList() {
    if (blocked || running.current || !available) return;
    const retained = paths.filter(path => checked.has(path));
    if (!connection) return updateSelection(retained);
    if (!jobs.draft || stale) return;
    refresh.current = request;
    running.current = true;
    setWorking(true);
    setFailed(false);
    try {
      const next = await refreshJobDraft(connection, request.id, jobs.draft);
      if (refresh.current !== request) return;
      if (!next) return setRefreshError("stale");
      setRefreshError(null);
      jobs.setDraft(next);
      updateSelection(retained, false, next);
    } catch {
      if (refresh.current === request) setRefreshError("failed");
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  async function confirm(save: boolean) {
    if (blocked || running.current || !(save ? ready : canSubmit)) return;
    running.current = true;
    setWorking(true);
    setFailed(false);
    try {
      const fixes = jobs.draft ? { fingerprint: jobs.draft.fingerprint, links: jobs.draft.links } : undefined;
      const saved = !save && onSubmitFiles
        ? await onSubmitFiles(description, fixes, selection)
        : fixes ? await onConfirm(description, fixes) : await onConfirm(description);
      if (saved) {
        jobs.savePreference();
        onClose();
      } else {
        setFailed(true);
        if (submittingShelf && connection && jobs.draft) {
          // Perforce can save the form before rejecting submit -e.
          const next = await refreshJobDraft(connection, request.id, {
            ...jobs.draft, description, originalLinks: jobs.draft.links,
          }).catch(() => null);
          if (next) jobs.setDraft(next);
        }
      }
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  const form = (
    <form data-change-editor className="flex min-h-0 min-w-0 flex-col" onSubmit={event => event.preventDefault()} onKeyDown={event => {
      if (onSubmitFiles && request.id !== "default" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        if (!event.repeat && !event.nativeEvent.isComposing) void confirm(true);
      }
    }}>
      <div className="grid min-h-0 grid-cols-1 content-start gap-3 overflow-y-auto overscroll-y-none p-4">
        {!inline && <DialogHeader>
          <DialogTitle>{t(submittingShelf ? "p4.submitShelf" : submitting ? "p4.changeDialog.submitTitle" : "p4.changeDialog.editTitle")}</DialogTitle>
          <DialogDescription>
            {t(submittingShelf ? "p4.changeDialog.submitShelfDescription" : submitting ? openedStream ? "p4.streamWork.submitHint" : "p4.changeDialog.submitDescription" : request.id === "default" ? "p4.changeDialog.defaultDescription" : "p4.changeDialog.editDescription")}
          </DialogDescription>
        </DialogHeader>}
        {inline && request.id === "default" && <p className="text-sm">{t("p4.changeDialog.defaultDescription")}</p>}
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
            onChange={(event) => {
              setDescription(event.target.value);
              onDraft?.({ request, selection, text: event.target.value, jobs: jobs.draft ?? undefined });
              setFailed(false);
            }}
          />
        </div>
        {changed && <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
          {t(refreshError === "stale" ? "p4.shelfReview.stale" : refreshError ? "p4.jobs.loadFailed" : "p4.changeDialog.changedFiles")}
          <Button variant="outline" size="sm" type="button" disabled={blocked || !available || (!!connection && (!jobs.draft || !!stale))} onClick={() => void updateList()}>{t("p4.changeDialog.refreshFiles")}</Button>
        </div>}
        {onSubmitFiles && openedStream && !changed && checked.size < paths.length &&
          <Button variant="outline" size="sm" type="button" disabled={blocked} onClick={() => updateSelection(paths)}>{t("p4.changeDialog.selectAll")}</Button>}
        <ChangeContents selection={onSubmitFiles && paths.length ? { checked, disabled: blocked || changed || openedStream, update: updateSelection } : undefined}
          shelfAction={submitting && !submittingShelf && shelved && onManageShelf && (
            <HoverTip label={t("p4.deleteShelf")}>
              <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-destructive"
                disabled={blocked || shelf?.status !== "ready" || !shelf.detail.shelfFingerprint} onClick={onManageShelf}>
                <Trash2Icon /><span className="sr-only">{t("p4.deleteShelf")}</span>
              </Button>
            </HoverTip>
          )}
          connection={request.connection} mode={onSubmitFiles ? "submit" : request.mode} change={change} shelf={shelf} loadShelf={loadShelf} />
        {onSubmitFiles && change && request.connection && !changed && reviewPaths && reviewPaths.length > 0 &&
          <InlineReview key={shelf?.status === "ready" ? shelf.detail.shelfFingerprint : undefined} change={change} connection={request.connection} selectedPaths={reviewPaths} shelfPaths={shelfPaths} />}
        {connection && (jobs.failed || stale
          ? <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
            {t(stale ? "p4.jobs.stale" : "p4.jobs.loadFailed")}
            {jobs.failed && <Button variant="outline" size="sm" disabled={blocked || !available} onClick={jobs.retry}>{t("p4.jobs.retry")}</Button>}
          </div>
          : jobs.draft
            ? <ChangeJobs connection={connection} draft={jobs.draft} onChange={next => {
              jobs.setDraft(next);
              onDraft?.({ request, selection, text: text ?? undefined, jobs: next });
            }} disabled={blocked} />
            : <p role="status" className="text-xs text-muted-foreground">{t("p4.jobs.loading")}</p>)}
        {submittingShelf && shelf?.status === "ready" && !shelf.detail.shelfFingerprint &&
          <p role="alert" className="text-sm text-destructive">{t("p4.shelfReview.unavailable")}</p>}
        {submittingShelf && (openedCount > 0 || openedStream) ? <p role="alert" className="text-xs text-muted-foreground">{t("p4.changeDialog.submitShelfOpened")}</p> : null}
        {!available ? <p role="alert" className="text-sm text-destructive">{t("p4.changeDialog.unavailable")}</p> : null}
        {failed ? <p role="alert" className="text-sm text-destructive">{t("p4.changeDialog.failed")}</p> : null}
      </div>
      <div className="grid shrink-0 gap-2 border-t bg-popover px-4 py-3">
        {!shelved && restricted && <p role="alert" className="text-xs text-destructive">{t("p4.changeDialog.wholeChange")}</p>}
        {!shelved && needsConsent && !changed && <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" disabled={blocked} checked={!!selection.moveUncheckedToDefault}
            onChange={event => updateSelection(selection.selectedPaths, event.target.checked)} />
          {t("p4.changeDialog.moveUnchecked", { count: paths.length - checked.size })}
        </label>}
        {submitting && !submittingShelf && shelved &&
          <p role="alert" className="text-xs text-destructive">{t("p4.changeDialog.shelvedSubmit")}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={working} onClick={expanded && onCollapse ? onCollapse : onClose}>{t(expanded && onCollapse ? "p4.changeDialog.backToPane" : "p4.cancel")}</Button>
          {(!submitting || onSubmitFiles) && <Button variant={submitting ? "outline" : "default"} disabled={blocked || !ready} onClick={() => void confirm(true)}>
            {t(request.id === "default" ? "p4.createNumbered" : "p4.save")}
          </Button>}
          {submitting && <Button disabled={blocked || !canSubmit} onClick={() => void confirm(false)}>
            {working && <Loader2Icon className="animate-spin" />}
            {t(submittingShelf ? "p4.submitShelf" : "p4.submitChangelist")}
          </Button>}
        </div>
      </div>
    </form>
  );
  if (inline) return <div className="grid h-full min-h-0 grid-cols-1 grid-rows-1">{form}</div>;
  return (
    <Dialog open onOpenChange={(open) => !open && !running.current && (onCollapse ?? onClose)()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 sm:max-w-2xl" showCloseButton={!working} onCloseAutoFocus={onCloseAutoFocus}>
        {form}
      </DialogContent>
    </Dialog>
  );
}
