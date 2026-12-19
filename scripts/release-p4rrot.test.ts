import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { preflight, publishRelease } from "./release-p4rrot.mjs";

vi.mock("./release-version.mjs", async (importOriginal) => ({
  ...await importOriginal<typeof import("./release-version.mjs")>(),
  checkVersions: async () => "1.8.0",
}));

const tag = "v1.10.0";
const name = "p4rrot_1.10.0_x64-setup.exe";
const installer = Buffer.from("test installer");
const keys = generateKeyPairSync("ed25519");
const keyId = Buffer.alloc(8, 1);
const packet = Buffer.concat([Buffer.from("Ed"), keyId, keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
const publicKey = Buffer.from(`untrusted comment: test key\n${packet.toString("base64")}\n`).toString("base64");
const temporary: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function signature(version = "1.10.0", filename = name) {
  const digest = createHash("blake2b512").update(installer).digest();
  const signed = sign(null, digest, keys.privateKey);
  const message = Buffer.concat([Buffer.from("ED"), keyId, signed]);
  const comment = `timestamp:1\tfile:${filename}\tversion:${version}`;
  const global = sign(null, Buffer.concat([signed, Buffer.from(comment)]), keys.privateKey);
  return Buffer.from([
    "untrusted comment: test signature", message.toString("base64"),
    `trusted comment: ${comment}`, global.toString("base64"), "",
  ].join("\n")).toString("base64");
}

function fixture() {
  vi.stubEnv("GITHUB_TRIGGERING_ACTOR", "MrFok");
  const context = {
    eventName: "workflow_dispatch", ref: "refs/heads/p4rrot", actor: "MrFok",
    sha: "a".repeat(40), repo: { owner: "MrFok", repo: "p4rrot" },
  };
  const tags = [{ name: "v1.9.9" }];
  const releases: { id: number; tag_name: string }[] = [];
  const draft = {
    id: 12, tag_name: tag, target_commitish: context.sha, draft: true, prerelease: false,
    html_url: "https://github.com/MrFok/p4rrot/releases/tag/untagged-abc",
    assets: [] as { name: string; state: string; size: number; digest: string; browser_download_url: string }[],
  };
  const repos = {
    getBranch: vi.fn(async () => ({ data: { commit: { sha: context.sha } } })),
    listTags: vi.fn(), listReleases: vi.fn(),
    createRelease: vi.fn(async () => {
      releases.push(draft);
      return { data: draft };
    }),
    getRelease: vi.fn(async () => ({ data: draft })),
    uploadReleaseAsset: vi.fn(async ({ name, data }: { name: string; data: Buffer }) => {
      draft.assets.push({
        name, state: "uploaded", size: data.length, digest: `sha256:${createHash("sha256").update(data).digest("hex")}`,
        browser_download_url: `https://github.com/MrFok/p4rrot/releases/download/untagged-abc/${name}`,
      });
    }),
    updateRelease: vi.fn(),
  };
  const github = {
    rest: { repos },
    paginate: async (method: unknown) => {
      if (method === repos.listTags) return tags;
      if (method === repos.listReleases) return releases;
      throw new Error("Unexpected API call");
    },
  };
  return { github, context, tag, publicKey, repos, tags, releases, draft, notes: "Compare a shelf with your workspace." };
}

async function packaged(bytes = installer, sig = signature()) {
  const directory = await mkdtemp(path.join(tmpdir(), "p4rrot-release-"));
  temporary.push(directory);
  await writeFile(path.join(directory, name), bytes);
  if (sig) await writeFile(path.join(directory, `${name}.sig`), sig);
  return { ...fixture(), directory, sig };
}

describe("p4rrot release validation", () => {
  it("prepares the required native updater config without writing to GitHub", async () => {
    const input = fixture();
    expect(await preflight(input)).toEqual({
      bundle: { createUpdaterArtifacts: true },
      plugins: { updater: { pubkey: publicKey, requireSignedVersion: true, allowDowngrades: false } },
    });
    expect(input.repos.getBranch).toHaveBeenCalledWith({ ...input.context.repo, branch: "p4rrot" });
    expect(input.repos.createRelease).not.toHaveBeenCalled();
    for (const notes of ["  ", "\u6587".repeat(6000)]) {
      await expect(preflight({ ...input, notes })).rejects.toThrow("Release notes");
    }
    expect(input.repos.updateRelease).not.toHaveBeenCalled();
    for (const bad of ["", "invalid", publicKey + "!"]) {
      await expect(preflight({ ...input, publicKey: bad })).rejects.toThrow("public key");
    }
  });

  it("requires an owner dispatch and owner rerun from the fork branch at its tip", async () => {
    const input = fixture();
    for (const change of [
      { ref: "refs/heads/master" }, { ref: "refs/tags/p4rrot" }, { eventName: "push" }, { actor: "other" },
      { repo: { owner: "MrFok", repo: "other" } }, { repo: { owner: "other", repo: "p4rrot" } },
    ]) {
      await expect(preflight({ ...input, context: { ...input.context, ...change } })).rejects.toThrow("Only the owner");
    }
    input.repos.getBranch.mockResolvedValueOnce({ data: { commit: { sha: "b".repeat(40) } } });
    await expect(preflight(input)).rejects.toThrow("advanced");
    vi.stubEnv("GITHUB_TRIGGERING_ACTOR", "other");
    await expect(preflight(input)).rejects.toThrow("Only the owner");
  });

  it("requires stable installer versions newer than source, tags and reserved drafts", async () => {
    const input = fixture();
    for (const tag of ["v1.8.0", "v1.7.0", "v1.9.8", "v1.9.9", "v2.0.0-beta", "v65536.0.0"]) {
      await expect(preflight({ ...input, tag })).rejects.toThrow();
    }
    input.releases.push({ id: 2, tag_name: tag });
    await expect(preflight(input)).rejects.toThrow("already exists");
  });
});

describe("p4rrot Windows publication", () => {
  it("publishes only the checked NSIS pair and a stable single-platform manifest", async () => {
    const input = await packaged();
    const { repos, context } = input;
    await publishRelease(input);
    expect(repos.createRelease).toHaveBeenCalledWith(expect.objectContaining({
      ...context.repo, tag_name: tag, target_commitish: context.sha, draft: true, prerelease: false,
    }));
    const uploads = repos.uploadReleaseAsset.mock.calls.map(([value]) => value);
    expect(uploads.map((value) => value.name)).toEqual([name, `${name}.sig`, "latest.json"]);
    expect(uploads[0].data).toEqual(installer);
    expect(uploads[1].data.toString()).toBe(input.sig);
    const manifest = JSON.parse(uploads[2].data.toString());
    expect(manifest.version).toBe("1.10.0");
    expect(manifest.notes).toBe(input.notes);
    expect(repos.createRelease).toHaveBeenCalledWith(expect.objectContaining({ body: input.notes }));
    expect(new Date(manifest.pub_date).toISOString()).toBe(manifest.pub_date);
    expect(manifest.platforms).toEqual({
      "windows-x86_64": {
        signature: input.sig,
        url: "https://github.com/MrFok/p4rrot/releases/download/v1.10.0/p4rrot_1.10.0_x64-setup.exe",
      },
    });
    expect(repos.updateRelease).toHaveBeenCalledWith({
      ...context.repo, release_id: 12, draft: false, tag_name: tag, target_commitish: context.sha, make_latest: "true",
    });
  });

  it("rejects a renamed package even with a valid signature over its bytes and version", async () => {
    const input = await packaged(installer, signature("1.10.0", "p4rrot_1.10.0_arm64-setup.exe"));
    await expect(publishRelease(input)).rejects.toThrow("installer filename");
    expect(input.repos.createRelease).not.toHaveBeenCalled();
  });

  it("refuses missing, malformed, wrong-version and mismatched signatures before creating a draft", async () => {
    for (const input of [
      await packaged(installer, ""), await packaged(installer, "malformed"),
      await packaged(installer, signature("1.9.9")), await packaged(Buffer.from("changed")), await packaged(Buffer.alloc(0)),
    ]) {
      await expect(publishRelease(input)).rejects.toThrow();
      expect(input.repos.createRelease).not.toHaveBeenCalled();
    }
  });

  it("keeps the draft private when assets, tags or source change during upload", async () => {
    for (const change of [
      ({ draft }: ReturnType<typeof fixture>) => { draft.assets[0].digest = "changed"; },
      ({ draft }: ReturnType<typeof fixture>) => { draft.assets[1].browser_download_url = "https://example.test/other"; },
      ({ draft }: ReturnType<typeof fixture>) => { draft.assets[2].state = "starter"; },
      ({ draft }: ReturnType<typeof fixture>) => { draft.target_commitish = "other"; },
      ({ tags }: ReturnType<typeof fixture>) => { tags.push({ name: tag }); },
      ({ releases }: ReturnType<typeof fixture>) => { releases.push({ id: 13, tag_name: "v2.0.0" }); },
      ({ repos }: ReturnType<typeof fixture>) => { repos.getBranch.mockResolvedValueOnce({ data: { commit: { sha: "other" } } }); },
    ]) {
      const input = await packaged();
      input.repos.getRelease.mockImplementationOnce(async () => {
        change(input);
        return { data: input.draft };
      });
      await expect(publishRelease(input)).rejects.toThrow();
      expect(input.repos.updateRelease).not.toHaveBeenCalled();
    }
  });
});
