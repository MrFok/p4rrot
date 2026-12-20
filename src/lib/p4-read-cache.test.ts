import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import type { FileDiff } from "@/types/diff";
import type { P4Connection, P4FileSource, P4JobPage } from "@/types/p4";
import { p4Api } from "./p4";
import { invalidateJobs, readJobTitles, submittedJobs, titles, watchJobs } from "./p4-job-cache";
import { invalidatePreviews } from "./p4-preview-cache";
import { createP4ReadCache } from "./p4-read-cache";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const command = vi.mocked(invoke);
const connection: P4Connection = {
  port: "example.test:1666", server: "primary", user: "sample", client: "dev",
  root: "/sample", stream: "//project/dev", charset: "utf8",
};
const path = "//depot/file.txt";
const revision = { kind: "revision", depotPath: path, revision: "2" } as const;
const pair = { path, base: { ...revision, revision: "1" }, head: revision };
const diff: FileDiff = { path, oldPath: null, binary: false, truncated: false, lines: [] };
const jobs: P4JobPage = { jobs: [{ id: "job1", description: "First", status: "open" }], more: false };
const empty: P4JobPage = { jobs: [], more: false };

afterEach(() => {
  invalidatePreviews(connection);
  invalidateJobs(connection, "server");
  command.mockReset();
  vi.useRealTimers();
});

it("shares pending and completed revision reads but separates paths, revisions, whitespace and comparison order", async () => {
  command.mockResolvedValue(diff);
  const read = () => p4Api.revisionDiff({ ...connection }, path, "2");
  await Promise.all([read(), read()]);
  expect(await read()).toEqual(diff);
  expect(command).toHaveBeenCalledOnce();
  await p4Api.revisionDiff(connection, path, "2", true);
  await p4Api.revisionDiff(connection, path, "3");
  await p4Api.revisionDiff(connection, path + ".bak", "2");
  expect(command).toHaveBeenCalledTimes(4);
  command.mockResolvedValue({ kind: "diff", diff });
  await p4Api.compareFiles(connection, pair);
  await p4Api.compareFiles(connection, { ...pair });
  await p4Api.compareFiles(connection, pair, true);
  await p4Api.compareFiles(connection, { ...pair, base: pair.head, head: pair.base });
  expect(command).toHaveBeenCalledTimes(7);
});

it("reuses fixed images, annotations and submitted stream diffs, and skips oversized results", async () => {
  command.mockResolvedValueOnce({ before: null, after: null }).mockResolvedValueOnce([]).mockResolvedValue(diff);
  for (let i = 0; i < 2; ++i) {
    await p4Api.imagePair(connection, { kind: "revision", path, revision: "2" });
    await p4Api.annotate(connection, path, "2");
    await p4Api.streamChangeDiff(connection, { kind: "submitted", path: "//project/dev", change: "42" });
  }
  expect(command).toHaveBeenCalledTimes(3);
  command.mockResolvedValueOnce({ ...diff, lines: [{ content: "x".repeat(600_000) }] });
  await p4Api.revisionDiff(connection, path, "2");
  expect(await p4Api.revisionDiff(connection, path, "2")).toEqual(diff);
  expect(command).toHaveBeenCalledTimes(5);
});

it("never merges overlapping workspace or shelf reads or reuses them after replacement", async () => {
  const workspace = { kind: "workspace" } as const;
  const stream = { kind: "shelf", path: "//project/dev", change: "42" } as const;
  const images: P4FileSource[] = [
    { kind: "opened", path }, { kind: "shelf", path, changeId: "42" },
    { kind: "compare", request: { ...pair, head: workspace } }, { kind: "resolve", path },
  ];
  const reads = [
    () => p4Api.openedDiff(connection, path),
    () => p4Api.shelfDiff(connection, path, "42"),
    () => p4Api.streamChangeDiff(connection, stream),
    () => p4Api.revisionDiff(connection, "local.txt", "2"),
    ...images.map(source => () => p4Api.imagePair(connection, source)),
  ];
  for (const read of reads) {
    command.mockResolvedValueOnce("old").mockResolvedValueOnce("new").mockResolvedValueOnce("latest");
    expect(await Promise.all([read(), read()])).toEqual(["old", "new"]);
    expect(await read()).toBe("latest");
  }
  for (const request of [{ ...pair, base: workspace }, { ...pair, head: workspace }]) {
    command.mockResolvedValueOnce({ kind: "diff", diff }).mockResolvedValueOnce({ kind: "diff", diff: { ...diff, binary: true } });
    await p4Api.compareFiles(connection, request);
    expect((await p4Api.compareFiles(connection, request)).binary).toBe(true);
  }
});

it("isolates every connection field and refreshes only the requested workspace", async () => {
  command.mockResolvedValue(jobs);
  const read = (scope: P4Connection) => p4Api.submittedJobs(scope, "42");
  const others = [
    { root: "/other" }, { port: "other.test:1666" }, { user: "other" }, { client: "other" },
    { stream: null }, { charset: "" }, { server: "other" },
  ].map(change => ({ ...connection, ...change }));
  await read(connection);
  for (const other of others) await read(other);
  expect(command).toHaveBeenCalledTimes(8);
  await p4Api.refreshPending(connection);
  for (const other of others) await read(other);
  expect(command).toHaveBeenCalledTimes(9);
  await read(connection);
  expect(command).toHaveBeenCalledTimes(10);
  for (const other of others) invalidateJobs(other);
});

it("drops old and destination previews when switching streams and expires job data without a refresh", async () => {
  vi.useFakeTimers();
  const next = { ...connection, stream: "//project/release" };
  const read = (scope: P4Connection) => p4Api.revisionDiff(scope, path, "2");
  command.mockResolvedValueOnce(diff).mockResolvedValueOnce(diff).mockResolvedValueOnce(next)
    .mockResolvedValueOnce(diff).mockResolvedValueOnce(diff).mockResolvedValueOnce(jobs).mockResolvedValueOnce(empty);
  await read(connection);
  await read(next);
  await p4Api.applySwitch(connection, { target: next.stream });
  expect(await read(connection)).toEqual(diff);
  expect(await read(next)).toEqual(diff);
  expect(command).toHaveBeenCalledTimes(5);
  expect(await p4Api.submittedJobs(next, "42")).toEqual(jobs);
  vi.advanceTimersByTime(30_000);
  expect(await p4Api.submittedJobs(next, "42")).toEqual(empty);
  invalidatePreviews(next);
});

it("shares display reads, retries errors and always reloads edit fingerprints", async () => {
  command.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(jobs)
    .mockResolvedValueOnce({ description: "Detail" }).mockResolvedValueOnce(["42"])
    .mockResolvedValueOnce({ change: { status: "submitted", description: "Message", files: [] } });
  await expect(p4Api.submittedJobs(connection, "42")).rejects.toThrow("offline");
  for (let i = 0; i < 3; ++i) {
    expect(await p4Api.submittedJobs(connection, "42")).toEqual(jobs);
    expect(await p4Api.jobDetail(connection, "job1")).toMatchObject({ description: "Detail" });
    expect(await p4Api.jobChanges(connection, "job1")).toEqual(["42"]);
    expect((await p4Api.describe(connection, "42")).change.description).toBe("Message");
  }
  expect(command).toHaveBeenCalledTimes(5);
  command.mockResolvedValueOnce({ fingerprint: "before" }).mockResolvedValueOnce({ fingerprint: "after" });
  expect((await p4Api.changeJobs(connection, "43")).fingerprint).toBe("before");
  expect((await p4Api.changeJobs(connection, "43")).fingerprint).toBe("after");
});

it("invalidates linked jobs across clients at both sides of a partially failed shelf submit", async () => {
  const other = { ...connection, client: "other" };
  const read = () => p4Api.submittedJobs(other, "42");
  let reject!: (error: Error) => void;
  command.mockResolvedValueOnce(jobs).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce(empty).mockResolvedValueOnce(jobs);
  expect(await read()).toEqual(jobs);
  const writing = p4Api.submitShelf(connection, "42", "Submit", "snapshot");
  expect(await read()).toEqual(empty);
  reject(new Error("submit failed"));
  await expect(writing).rejects.toThrow("submit failed");
  expect(await read()).toEqual(jobs);
});

it("discards in-flight titles and pages on save without letting a late completion replace a newer read", async () => {
  let finish!: (value: P4JobPage) => void;
  const pending = new Promise<P4JobPage>(resolve => { finish = resolve; });
  const search = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(jobs);
  const titles = () => readJobTitles(connection, ["job1"], search);
  const read = () => p4Api.submittedJobs(connection, "42");
  command.mockReturnValueOnce(pending).mockResolvedValueOnce("42").mockResolvedValueOnce(jobs);
  const old = [read(), titles(), read(), titles()];
  await p4Api.saveChange(connection, "42", "Revised");
  await read();
  await titles();
  finish(empty);
  await Promise.all(old);
  expect(await read()).toEqual(jobs);
  expect(await titles()).toEqual([["job1", "First"]]);
  expect(command).toHaveBeenCalledTimes(3);
  expect(search).toHaveBeenCalledTimes(2);
});

it("bounds pending and settled reads by recency and absolute age, including a late rejection", async () => {
  vi.useFakeTimers();
  const cache = createP4ReadCache<number>(2, 100);
  let reject!: (error: Error) => void;
  const load = vi.fn().mockReturnValueOnce(new Promise((_, fail) => { reject = fail; })).mockResolvedValue(1);
  const read = (id: string) => cache.read(connection, id, load);
  const late = read("a");
  await read("b");
  await read("c");
  await read("b");
  await read("a");
  reject(new Error("late"));
  await expect(late).rejects.toThrow("late");
  vi.advanceTimersByTime(90);
  await read("a");
  await read("b");
  expect(load).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(10);
  await read("a");
  expect(load).toHaveBeenCalledTimes(5);
});

it("bounds speculative reads while scrolling and reuses warm revisions", async () => {
  const { prefetchVisible } = await import("./p4-preview-cache");
  const files = Array.from({ length: 10_000 }, (_, index) => ({
    depotPath: "//depot/" + index, rev: "3", action: "edit", localPath: "", binary: false,
    status: "edit", detail: "", shelved: false,
  }));
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  command.mockImplementation(async (_name, args) => {
    await pending;
    return { ...diff, path: (args as { depotPath: string }).depotPath };
  });
  const read = (path: string, rev: string) => p4Api.revisionDiff(connection, path, rev);
  for (let i = 0; i < files.length; i += 20) {
    prefetchVisible(files.slice(i, i + 20), files[0].depotPath, read);
  }
  expect(command).toHaveBeenCalledTimes(2);
  release();
  for (const file of files.slice(1, 3)) {
    expect((await read(file.depotPath, file.rev)).path).toBe(file.depotPath);
  }
  expect(command).toHaveBeenCalledTimes(2);
});

it("coalesces refreshes without extending the display deadline or reusing oversized pages", async () => {
  vi.useFakeTimers();
  let finish!: (page: P4JobPage) => void;
  const pending = new Promise<P4JobPage>(resolve => { finish = resolve; });
  command.mockResolvedValueOnce(jobs).mockReturnValueOnce(pending);
  const read = () => p4Api.submittedJobs(connection, "71");
  await read();
  vi.advanceTimersByTime(30_001);
  const refresh = read();
  expect(read()).toBe(refresh);
  expect(command).toHaveBeenCalledTimes(2);
  expect(submittedJobs.peek(connection, "71")).toEqual(jobs);
  expect(submittedJobs.peek({ ...connection, user: "other" }, "71")).toBeUndefined();
  vi.advanceTimersByTime(90_000);
  expect(submittedJobs.peek(connection, "71")).toBeUndefined();
  finish({ jobs: Array(51).fill(jobs.jobs[0]), more: true });
  await refresh;
  expect(submittedJobs.peek(connection, "71")).toBeUndefined();
  command.mockResolvedValueOnce(empty);
  expect(await read()).toEqual(empty);
});

it("clears a lost login across clients and ignores late title replies without flushing other accounts", async () => {
  const otherClient = { ...connection, client: "second" };
  const otherUser = { ...connection, user: "other" };
  const expired = { code: "p4LoginRequired", message: "Expired" };
  command.mockResolvedValueOnce(jobs).mockResolvedValueOnce(jobs).mockRejectedValueOnce(expired);
  await p4Api.submittedJobs(otherClient, "42");
  await p4Api.submittedJobs(otherUser, "42");
  let finish!: (page: P4JobPage) => void;
  const pending = new Promise<P4JobPage>(resolve => { finish = resolve; });
  const old = readJobTitles(otherClient, ["job1"], () => pending);
  await expect(p4Api.submittedJobs(connection, "42")).rejects.toMatchObject(expired);
  finish(jobs);
  await old;
  expect(titles.peek(otherClient, "job1")).toBeUndefined();
  expect(submittedJobs.peek(otherClient, "42")).toBeUndefined();
  expect(submittedJobs.peek(otherUser, "42")).toEqual(jobs);
});

it("resumes mounted summaries only after a successful challenge, including other clients of the same account", async () => {
  const client = { ...connection, client: "second" };
  const notify = vi.fn();
  const stop = watchJobs(client, notify);
  try {
    command.mockResolvedValueOnce("codeRequired").mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce("ready");
    submittedJobs.remember(client, "42", jobs);
    expect(await p4Api.login(connection, "")).toBe("codeRequired");
    expect(submittedJobs.peek(client, "42")).toBeUndefined();
    await expect(p4Api.login(connection, "", "invalid")).rejects.toThrow("denied");
    expect(notify).not.toHaveBeenCalledWith("refresh");
    expect(await p4Api.login(connection, "", "fixture")).toBe("ready");
    expect(notify).toHaveBeenLastCalledWith("refresh");
  } finally {
    stop();
  }
});

it("reuses the selected revision while the linked issue provider is still unavailable", async () => {
  command.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(diff);
  const jobs = p4Api.submittedJobs(connection, "42");
  const read = () => p4Api.revisionDiff(connection, path, "2");
  expect(await read()).toEqual(diff);
  expect(p4Api.submittedJobs(connection, "42")).toBe(jobs);
  expect(await read()).toEqual(diff);
  expect(command).toHaveBeenCalledTimes(2);
});
