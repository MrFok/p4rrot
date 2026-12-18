import { useEffect, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { columnWidths, ColumnResizeHandle, ResizableColumns } from "@/components/ui/resizable-columns";
import { useTranslation } from "@/i18n";
import type { PendingShelf } from "@/state/p4-session";
import type { P4Changelist, P4Connection, P4File } from "@/types/p4";
import { revealFile } from "@/lib/p4-navigation";
import { openP4File } from "@/lib/p4-open-file";
import { useExpansion, useExpansionScope } from "@/state/use-p4-expansion";
import { ShelfReadError } from "./p4-pending-shelf";

export type ChangeContentsProps = {
  change?: P4Changelist;
  shelf?: PendingShelf;
  loadShelf?: (id: string, retry?: boolean) => Promise<void>;
};

const pageSize = 100;
const fileLimits = {
  file: { min: 72, max: 960, initial: "44cqi" },
  action: { min: 64, max: 320, initial: "6rem" },
};
const folderMin = 64;

type FileSelection = {
  checked: Set<string>;
  disabled: boolean;
  update: (paths: string[]) => void;
};

function FileList({ label, files, stream, selection, action, children, onOpen, open, onToggle }: {
  open: boolean;
  onToggle: () => void;
  onOpen: (path: string) => void;
  label: string;
  files?: P4File[];
  stream?: string;
  selection?: FileSelection;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <div className="min-w-0 rounded-md border text-xs">
      <div className="flex items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} onClick={onToggle}
          className="group/list flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-medium hover:bg-muted">
          <ChevronRightIcon className="size-3.5 shrink-0 group-aria-expanded/list:rotate-90" />
          {label}
          {files && <span className="text-muted-foreground tabular-nums">{selection && `${selection.checked.size}/`}{files.length}</span>}
        </button>
        {action}
      </div>
      <div hidden={!open} className="border-t">
        {children}
        {stream && <div className="break-all px-2 py-1">{t("p4.streamWork.title")} · {stream}</div>}
        {files && files.length > 0 && <FileTable label={label} files={files} selection={selection} onOpen={onOpen} />}
        {files?.length === 0 && !stream && <p className="px-2 py-1 text-muted-foreground">{t("p4.changeDialog.emptyFiles")}</p>}
      </div>
    </div>
  );
}

function FileTable({ label, files, selection, onOpen }: {
  label: string; files: P4File[]; selection?: FileSelection; onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(pageSize);
  const available = selection ? "100cqi - 2rem" : "100cqi";
  const [actionWidth, fileWidth] = columnWidths(fileLimits, ["action", "file"], available, folderMin);
  return (
    <div className="@container max-h-36 scroll-pt-7 overflow-y-auto overscroll-y-none [scrollbar-gutter:stable]">
      <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-left">
        <thead className="text-muted-foreground [&_th]:sticky [&_th]:top-0 [&_th]:bg-muted">
          <tr>
            {selection && <th className="z-10 w-8 text-center">
              <input type="checkbox" aria-label={t("p4.changeDialog.selectAll")} disabled={selection.disabled}
                checked={selection.checked.size === files.length}
                ref={node => { if (node) node.indeterminate = selection.checked.size > 0 && selection.checked.size < files.length; }}
                onChange={event => selection.update(event.target.checked ? files.map(file => file.depotPath) : [])} />
            </th>}
            <th style={{ width: fileWidth }} className="z-20 px-2 py-1 font-normal">
              <div className="truncate">{t("p4.changeDialog.file")}</div>
              <ColumnResizeHandle name="file" label={t("p4.changeDialog.file")} />
            </th>
            <th data-column-fill={folderMin} className="z-10 truncate px-2 py-1 font-normal">{t("p4.folder")}</th>
            <th style={{ width: actionWidth }} className="z-20 px-2 py-1 font-normal">
              <div className="truncate">{t("p4.changeDialog.action")}</div>
              <ColumnResizeHandle name="action" label={t("p4.changeDialog.action")} edge="left" />
            </th>
          </tr>
        </thead>
        <tbody>{files.slice(0, limit).map(file => {
          const path = file.depotPath || file.localPath;
          const split = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
          return <tr key={path} title={path} className="hover:bg-muted/50 [&_td]:border-t"
            onClick={event => {
              if ((event.ctrlKey || event.metaKey) && !(event.target instanceof HTMLInputElement)) revealFile(path);
            }}
            onDoubleClick={event => {
              if (!(event.target instanceof HTMLInputElement)) onOpen(path);
            }}>
            {selection && <td className="text-center">
              <input type="checkbox" aria-label={path} checked={selection.checked.has(path)} disabled={selection.disabled}
                onChange={event => {
                  const next = new Set(selection.checked);
                  if (event.target.checked) next.add(path);
                  else next.delete(path);
                  selection.update([...next]);
                }} />
            </td>}
            <td className="truncate px-2 py-1">{path.slice(split + 1)}</td>
            <td className="truncate px-2 text-muted-foreground">{path.slice(0, split + 1)}</td>
            <td className="break-words px-2">{file.action}
              {file.status === "conflict" && <span className="block text-destructive">{t("p4.resolve")}</span>}
            </td>
          </tr>;
        })}</tbody>
        {limit < files.length && <tfoot><tr><td colSpan={selection ? 4 : 3}>
          <Button size="xs" variant="ghost" onClick={() => setLimit(value => value + pageSize)}>{t("p4.changeDialog.moreFiles")}</Button>
        </td></tr></tfoot>}
      </table>
    </div>
  );
}

export function ChangeContents({ change, shelf, loadShelf, mode, selection, shelfAction, connection }: ChangeContentsProps & {
  connection?: P4Connection | null;
  selection?: FileSelection;
  mode: "edit" | "submit" | "submitShelf" | "shelve";
  shelfAction?: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (change?.shelved && !shelf) void loadShelf?.(change.id);
  }, [change, shelf, loadShelf]);
  const scope = useExpansionScope(connection ?? null);
  const [closed, update] = useExpansion(scope, "review");
  if (!change) return shelfAction ?? null;
  function group(id: string) {
    const open = !closed?.includes(id);
    return {
      open,
      onToggle: () => update((current = []) => open ? [...current, id] : current.filter(item => item !== id)),
    };
  }
  const opened = change.files.filter(file => !file.shelved);
  const detail = shelf?.status === "ready" ? shelf.detail : undefined;
  return (
    <ResizableColumns storageKey="p4rrot.columns.changeFiles.v1" limits={fileLimits} className="grid min-w-0 grid-cols-1 gap-2">
      {(mode !== "submitShelf" || opened.length > 0 || change.stream) &&
        <FileList {...group("opened:" + change.id)} label={t(mode === "shelve" ? "p4.changeDialog.shelveFiles" : mode === "submit" ? "p4.changeDialog.submitFiles" : "p4.changeDialog.openFiles")}
          onOpen={path => void openP4File(connection ?? null, { kind: "opened", path })}
          files={opened} selection={selection} stream={change.stream?.path} />}
      {change.shelved && <FileList {...group("shelf:" + change.id)} label={t(mode === "submitShelf" ? "p4.changeDialog.submitShelfFiles" : "p4.changeDialog.shelfFiles")}
        onOpen={path => void openP4File(connection ?? null, { kind: "shelf", path, changeId: change.id })}
        files={detail?.files} stream={detail?.shelvedStream?.path} action={shelfAction}>
        {!detail && (shelf?.status === "error"
          ? <ShelfReadError message={shelf.message} retry={() => void loadShelf?.(change.id, true)} />
          : <p role="status" className="px-2 py-1 text-muted-foreground">{t("p4.loading")}</p>)}
      </FileList>}
    </ResizableColumns>
  );
}
