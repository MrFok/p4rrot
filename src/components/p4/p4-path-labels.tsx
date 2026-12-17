import { PathLabel } from "@/components/path-label";
import { depotBase } from "@/lib/p4";
import { FileRevisionNumbers } from "./file-revision-numbers";

export function P4StreamName({ path }: { path: string }) {
  return <PathLabel path={path} className="max-w-[60%] text-[11px] text-muted-foreground" />;
}

export function ShelfFilePath({ path, directory, rev }: { path: string; directory: string; rev: string }) {
  const name = depotBase(path);
  const parent = path.slice(directory.length, path.lastIndexOf("/"));
  return <span title={path} className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-xs">
    <span className="flex min-w-0 max-w-full shrink-0 items-center gap-1.5">
      <span className="min-w-0 truncate">{name}</span>
      <FileRevisionNumbers file={{ rev }} />
    </span>
    {parent && <PathLabel path={parent} title={path} className="text-muted-foreground" />}
  </span>;
}
