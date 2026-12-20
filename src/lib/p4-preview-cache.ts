import type { FileDiff, ImagePair } from "@/types/diff";
import type { P4File, P4BlameLine, P4Connection, P4FileSource } from "@/types/p4";
import { createP4ReadCache, type ReadScope } from "./p4-read-cache";

const previewLifetime = 120_000;
const diffs = createP4ReadCache<FileDiff>(16, previewLifetime, diff =>
  diff.lines.length <= 12_000 && diff.lines.reduce((size, line) => size + line.content.length, 0) <= 512 * 1024);
const images = createP4ReadCache<ImagePair>(4, previewLifetime, pair =>
  (pair.before?.dataUrl?.length ?? 0) + (pair.after?.dataUrl?.length ?? 0) <= 2 * 1024 * 1024);
const annotations = createP4ReadCache<P4BlameLine[]>(4, previewLifetime, lines =>
  lines.length <= 5000 && lines.reduce((size, line) => size + line.content.length, 0) <= 512 * 1024);

// Workspace paths and shelf ids can denote different bytes even during a pending read.
function fixedRevision(source: P4FileSource) {
  switch (source.kind) {
    case "revision": return source.path.startsWith("//") && /^\d+$/.test(source.revision);
    case "compare": return [source.request.base, source.request.head].every(side =>
      side.kind === "revision" && /^\d+$/.test(side.revision));
    case "stream": return source.request.kind === "submitted";
    default: return false;
  }
}

export function readPreview(connection: P4Connection, source: P4FileSource, ignoreWhitespace: boolean, load: () => Promise<FileDiff>) {
  return fixedRevision(source) ? diffs.read(connection, [source, ignoreWhitespace], load) : load();
}

export function readImagePair(connection: P4Connection, source: P4FileSource, load: () => Promise<ImagePair>) {
  return fixedRevision(source) ? images.read(connection, source, load) : load();
}

export function readAnnotations(connection: P4Connection, path: string, revision: string, load: () => Promise<P4BlameLine[]>) {
  return fixedRevision({ kind: "revision", path, revision }) ? annotations.read(connection, [path, revision], load) : load();
}

export function invalidatePreviews(connection: P4Connection, scope: ReadScope = "workspace") {
  diffs.invalidate(connection, scope);
  images.invalidate(connection, scope);
  annotations.invalidate(connection, scope);
}

let warming = 0;
export function prefetchVisible(files: P4File[], selected: string, load: (path: string, rev: string) => Promise<FileDiff>) {
  const index = files.findIndex(file => file.depotPath === selected);
  const candidates = index < 0 ? files : [...files.slice(index + 1), ...files.slice(0, index).reverse()];
  for (const file of candidates) {
    if (warming >= 2) break;
    if (file.binary || !file.depotPath.startsWith("//") || !/^\d+$/.test(file.rev)) continue;
    warming++;
    void load(file.depotPath, file.rev).catch(() => {}).finally(() => { warming--; });
  }
}
