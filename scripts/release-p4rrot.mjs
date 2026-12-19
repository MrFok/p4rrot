import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { updaterPublicPacket, validateUpdaterSignature } from "./release-github.mjs";
import { checkVersions, parseReleaseTag, validateReleaseVersion } from "./release-version.mjs";

const repository = "MrFok/p4rrot";
const branch = "p4rrot";

function updaterOverlay(publicKey) {
  const pubkey = publicKey?.trim();
  updaterPublicPacket(pubkey);
  return {
    bundle: { createUpdaterArtifacts: true },
    plugins: { updater: { pubkey, requireSignedVersion: true, allowDowngrades: false } },
  };
}

async function checkSource({ github, context, tag }, draftId) {
  const { owner, repo } = context.repo;
  if (context.eventName !== "workflow_dispatch" || context.ref !== `refs/heads/${branch}`
    || `${owner}/${repo}` !== repository || context.actor !== owner || process.env.GITHUB_TRIGGERING_ACTOR !== owner) {
    throw new Error("Only the owner may dispatch or rerun a release from MrFok/p4rrot's p4rrot branch.");
  }
  const version = parseReleaseTag(tag);
  const source = await checkVersions();
  if (source === version) throw new Error("Release must be newer than the source version.");
  const repos = github.rest.repos;
  const [tags, releases, head] = await Promise.all([
    github.paginate(repos.listTags, { owner, repo, per_page: 100 }),
    github.paginate(repos.listReleases, { owner, repo, per_page: 100 }),
    repos.getBranch({ owner, repo, branch }),
  ]);
  if (head.data.commit.sha !== context.sha) throw new Error("Branch advanced. Dispatch from the current p4rrot revision.");
  validateReleaseVersion(tag, source, [
    ...tags.map((item) => item.name),
    ...releases.filter((item) => draftId === undefined || item.id !== draftId).map((item) => item.tag_name),
  ]);
}

export async function preflight(input) {
  if (!input.notes?.trim() || Buffer.byteLength(input.notes, "utf8") > 16 * 1024) {
    throw new Error("Release notes must be present and fit the app's 16 KiB limit.");
  }
  const overlay = updaterOverlay(input.publicKey);
  await checkSource(input);
  return overlay;
}

async function releaseFiles({ directory, tag, publicKey, notes }) {
  const version = parseReleaseTag(tag);
  const name = `p4rrot_${version}_x64-setup.exe`;
  const installer = { name, data: await readFile(path.join(directory, name)), type: "application/octet-stream" };
  const signature = validateUpdaterSignature(await readFile(path.join(directory, `${name}.sig`), "utf8"), {
    version, publicKey, installer,
  });
  const url = `https://github.com/${repository}/releases/download/${tag}/${name}`;
  const manifest = {
    version,
    notes: notes.trim(),
    pub_date: new Date().toISOString(),
    platforms: { "windows-x86_64": { url, signature } },
  };
  return [
    installer,
    { name: `${name}.sig`, data: Buffer.from(signature), type: "text/plain" },
    { name: "latest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), type: "application/json" },
  ];
}

function verifyDraft(draft, { context, tag }, files) {
  if (!Number.isSafeInteger(draft.id) || draft.id <= 0 || draft.draft !== true || draft.prerelease !== false || draft.tag_name !== tag
    || draft.target_commitish !== context.sha || draft.assets.length !== files.length) {
    throw new Error("Unexpected draft release contents or source.");
  }
  const prefix = `https://github.com/${repository}/releases/tag/`;
  const alias = draft.html_url.slice(prefix.length);
  if (!draft.html_url.startsWith(prefix) || (alias !== tag && !/^untagged-[a-zA-Z0-9]+$/.test(alias))) {
    throw new Error("Unexpected draft URL.");
  }
  for (const { name, data } of files) {
    const asset = draft.assets.find((value) => value.name === name);
    if (asset?.state !== "uploaded" || asset.size !== data.length
      || asset.digest !== `sha256:${createHash("sha256").update(data).digest("hex")}`
      || ![alias, tag].some((ref) => asset.browser_download_url === `https://github.com/${repository}/releases/download/${ref}/${name}`)) {
      throw new Error(`Draft asset failed verification: ${name}.`);
    }
  }
}

export async function publishRelease(input) {
  const { github, context, tag } = input;
  await preflight(input);
  const files = await releaseFiles(input);
  const repos = github.rest.repos;
  const source = { ...context.repo, tag_name: tag, target_commitish: context.sha };
  const { data: draft } = await repos.createRelease({
    ...source, name: `p4rrot ${tag}`, draft: true, prerelease: false,
    body: input.notes.trim(),
  });
  verifyDraft(draft, input, []);
  const release_id = draft.id;
  for (const { name, data, type } of files) {
    await repos.uploadReleaseAsset({
      ...context.repo, release_id, name, data,
      headers: { "content-type": type, "content-length": data.length },
    });
  }
  const { data } = await repos.getRelease({ ...context.repo, release_id });
  verifyDraft(data, input, files);
  await checkSource(input, release_id);
  await repos.updateRelease({ ...source, release_id, draft: false, make_latest: "true" });
}
