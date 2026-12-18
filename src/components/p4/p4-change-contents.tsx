import { useEffect, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import type { PendingShelf } from "@/state/p4-session";
import type { P4Changelist, P4File } from "@/types/p4";
import { ShelfReadError } from "./p4-pending-shelf";

export type ChangeContentsProps = {
  change?: P4Changelist;
  shelf?: PendingShelf;
  loadShelf?: (id: string, retry?: boolean) => Promise<void>;
};

const pageSize = 100;

type FileSelection = {
  checked: Set<string>;
  disabled: boolean;
  update: (paths: string[]) => void;
};

function FileList({ label, files, stream, selection, action, children }: {
  label: string;
  files?: P4File[];
  stream?: string;
  selection?: FileSelection;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  return (
    <div className="min-w-0 rounded-md border text-xs">
      <div className="flex items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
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
        {files && files.length > 0 && <FileTable label={label} files={files} selection={selection} />}
        {files?.length === 0 && !stream && <p className="px-2 py-1 text-muted-foreground">{t("p4.changeDialog.emptyFiles")}</p>}
      </div>
    </div>
  );
}

function FileTable({ label, files, selection }: { label: string; files: P4File[]; selection?: FileSelection }) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(pageSize);
  return (
    <div className="max-h-36 scroll-pt-7 overflow-y-auto overscroll-y-none [scrollbar-gutter:stable]">
      <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-left">
        <thead className="text-muted-foreground [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted">
          <tr>
            {selection && <th className="w-8 text-center">
              <input type="checkbox" aria-label={t("p4.changeDialog.selectAll")} disabled={selection.disabled}
                checked={selection.checked.size === files.length}
                ref={node => { if (node) node.indeterminate = selection.checked.size > 0 && selection.checked.size < files.length; }}
                onChange={event => selection.update(event.target.checked ? files.map(file => file.depotPath) : [])} />
            </th>}
            <th className="w-[44%] px-2 py-1 font-normal">{t("p4.changeDialog.file")}</th>
            <th className="px-2 py-1 font-normal">{t("p4.folder")}</th>
            <th className="w-24 px-2 py-1 font-normal">{t("p4.changeDialog.action")}</th>
          </tr>
        </thead>
        <tbody>{files.slice(0, limit).map(file => {
          const path = file.depotPath || file.localPath;
          const split = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
          return <tr key={path} title={path} className="hover:bg-muted/50 [&_td]:border-t">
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

export function ChangeContents({ change, shelf, loadShelf, mode, selection, shelfAction }: ChangeContentsProps & {
  selection?: FileSelection;
  mode: "edit" | "submit" | "submitShelf" | "shelve";
  shelfAction?: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (change?.shelved && !shelf) void loadShelf?.(change.id);
  }, [change, shelf, loadShelf]);
  if (!change) return shelfAction ?? null;
  const opened = change.files.filter(file => !file.shelved);
  const detail = shelf?.status === "ready" ? shelf.detail : undefined;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      {(mode !== "submitShelf" || opened.length > 0 || change.stream) &&
        <FileList label={t(mode === "shelve" ? "p4.changeDialog.shelveFiles" : mode === "submit" ? "p4.changeDialog.submitFiles" : "p4.changeDialog.openFiles")} files={opened} selection={selection} stream={change.stream?.path} />}
      {change.shelved && <FileList label={t(mode === "submitShelf" ? "p4.changeDialog.submitShelfFiles" : "p4.changeDialog.shelfFiles")}
        files={detail?.files} stream={detail?.shelvedStream?.path} action={shelfAction}>
        {!detail && (shelf?.status === "error"
          ? <ShelfReadError message={shelf.message} retry={() => void loadShelf?.(change.id, true)} />
          : <p role="status" className="px-2 py-1 text-muted-foreground">{t("p4.loading")}</p>)}
      </FileList>}
    </div>
  );
}
