import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, appendFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { EOL, tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const temp = await mkdtemp(join(tmpdir(), "p4rrot-"));
const root = join(temp, "workspace");
const db = join(temp, "db");
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const port = "127.0.0.1:" + socket.address().port;
const env = {
  ...process.env,
  P4PORT: port,
  P4USER: "sample",
  P4CLIENT: "test-client",
  P4CONFIG: ".p4config",
  P4TICKETS: join(temp, "tickets"),
  P4TRUST: join(temp, "trust"),
  P4RROT_TEST_ROOT: root,
};
delete env.P4PASSWD;
const peer = { user: "peer", client: "peer-client", cwd: join(temp, "peer") };
const sample = { user: env.P4USER, client: env.P4CLIENT, cwd: root };
const bundled = process.platform === "win32" && process.env.ProgramFiles
  ? join(process.env.ProgramFiles, "Perforce", "DVCS", "p4d.exe") : "p4d";

function p4(args, input, { user, client, cwd } = sample) {
  if (server.exitCode !== null) throw new Error("Test server exited unexpectedly");
  return execFileSync("p4", ["-p", port, "-u", user, "-c", client, ...args], {
    cwd, input, env, windowsHide: true, timeout: 8000, encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

await Promise.all([mkdir(root), mkdir(db)]);
await writeFile(join(root, env.P4CONFIG), "P4PORT=" + port + "\nP4USER=sample\nP4CLIENT=test-client\n");
await new Promise(resolve => socket.close(resolve));
function startServer() {
  return spawn(process.env.P4D || bundled, ["-r", db, "-p", port, "-J", "off", "-L", join(temp, "server.log")], {
    env, cwd: db, windowsHide: true, stdio: "ignore",
  });
}

async function stopServer() {
  if (server.pid && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
}

async function waitForServer() {
  await once(server, "spawn");
  for (let attempt = 0; ; attempt++) {
    try {
      const info = p4(["-ztag", "info"]);
      if (info.includes(db)) break;
      throw new Error("Expected an isolated server root");
    } catch (error) {
      if (attempt >= 40 || server.exitCode !== null) throw error;
      await delay(150);
    }
  }
}

function createClient(workspace = sample, exclusions = "") {
  const { user, client, cwd } = workspace;
  p4(["client", "-i"], `Client: ${client}\nOwner: ${user}\nRoot: ${cwd}\nView:\n\t//depot/... //${client}/...\n${exclusions}`, workspace);
}

const conflicts = ["resolve/manual.txt", "resolve/yours.txt", "resolve/theirs.txt"];

async function writeResolveFiles(cwd, side, lines, byte) {
  for (const file of conflicts) await writeFile(join(cwd, file), side);
  await writeFile(join(cwd, "resolve/clean.txt"), lines.join(EOL) + EOL);
  await writeFile(join(cwd, "resolve/data.bin"), Buffer.from([0, byte, 255]));
}

async function seedSearch() {
  createClient(sample, "\t-//depot/mixed/excluded.txt //test-client/mixed/excluded.txt\n");
  await mkdir(peer.cwd);
  createClient(peer);
  await mkdir(join(peer.cwd, "mixed"));
  const files = ["excluded", "never", "missing", "outdated"].map(name => "mixed/" + name + ".txt");
  for (const name of files) await writeFile(join(peer.cwd, name), "first\n");
  p4(["add", ...files], undefined, peer);
  p4(["submit", "-d", "Mixed mapped files"], undefined, peer);
  p4(["sync", "mixed/missing.txt", "mixed/outdated.txt"]);
  await rm(join(root, "mixed/missing.txt"), { force: true });
  p4(["edit", "mixed/outdated.txt"], undefined, peer);
  await appendFile(join(peer.cwd, "mixed/outdated.txt"), "newer\n");
  p4(["submit", "-d", "New revision"], undefined, peer);
}

async function seedWorkspace() {
  createClient();
  const file = join(root, "hello.txt");
  await writeFile(file, "first\n");
  await mkdir(join(root, "art"));
  await writeFile(join(root, "art", "notes.txt"), "original\n");
  await mkdir(join(root, "partial"));
  await writeFile(join(root, "partial", "editable.txt"), "original\n");
  await writeFile(join(root, "partial", "exclusive.txt"), "exclusive\n");
  await mkdir(join(root, "resolve"));
  await writeResolveFiles(root, "base", ["first", "middle", "last"], 1);
  p4(["add", "-t", "text", ...conflicts, "resolve/clean.txt"]);
  p4(["add", "-t", "binary", "resolve/data.bin"]);
  p4(["add", "hello.txt", "art/notes.txt", "partial/editable.txt"]);
  p4(["add", "-t", "text+l", "partial/exclusive.txt"]);
  p4(["submit", "-d", "Initial change"]);
  for (const text of ["second", "third"]) {
    p4(["edit", "hello.txt"]);
    await writeFile(file, text + "\n");
    p4(["submit", "-d", text + " revision"]);
  }
  const change = p4(["change", "-i"], "Change: new\nClient: test-client\nUser: sample\nDescription:\n\tCR-482 Update greeting\n");
  const id = change.match(/Change (\d+)/)[1];
  p4(["edit", "-c", id, "hello.txt"]);
  await appendFile(file, "working\n");
  p4(["shelve", "-c", id]);

  await mkdir(peer.cwd);
  createClient(peer);
  const asPeer = (args, input) => p4(args, input, peer);
  asPeer(["sync", "//depot/..."]);
  p4(["edit", "resolve/..."]);
  await writeResolveFiles(root, "local", ["local", "middle", "last"], 2);
  asPeer(["edit", "resolve/..."]);
  await writeResolveFiles(peer.cwd, "incoming", ["first", "middle", "incoming"], 3);
  asPeer(["submit", "-d", "Competing edits"]);
  const remote = asPeer(["change", "-i"], "Change: new\nClient: peer-client\nUser: peer\nDescription:\n\tPeer notes\n");
  const remoteId = remote.match(/Change (\d+)/)[1];
  asPeer(["edit", "-c", remoteId, "art/notes.txt"]);
  await appendFile(join(peer.cwd, "art", "notes.txt"), "peer edit\n");
  asPeer(["shelve", "-c", remoteId]);
  asPeer(["revert", "art/notes.txt"]);
  asPeer(["edit", "partial/exclusive.txt"]);
  env.P4RROT_TEST_PEER_SHELF = remoteId;

  p4(["configure", "set", "security=3"]);
  return setPassword();
}

function setPassword() {
  const secret = "Test!" + crypto.randomUUID() + "A";
  p4(["passwd"], secret + "\n" + secret + "\n");
  return secret;
}

async function seedMfa() {
  await writeFile(join(db, "local-auth.cjs"), [
    "const phase = process.argv[2];",
    "if (phase === 'pre') console.log(JSON.stringify({ status: 0, methodlist: [['app', 'Test code']] }));",
    "if (phase === 'init') console.log(JSON.stringify({ status: 0, scheme: 'otp-generated', token: 'test', message: 'Verification code' }));",
    "if (phase === 'check') {",
    "  const ok = require('node:fs').readFileSync(0, 'utf8').trim() === '012345';",
    "  console.log(JSON.stringify({ status: ok ? 0 : 1, message: ok ? 'ok' : 'incorrect' }));",
    "}",
  ].join("\n"));
  const user = "User: sample\nEmail: sample@example.test\nFullName: Sample\n";
  p4(["user", "-i"], user);
  const secret = setPassword();
  p4(["login"], secret + "\n");
  const triggers = ["pre", "init", "check"].map(phase =>
    "\t" + phase + " auth-" + phase + "-2fa auth \"node local-auth.cjs " + phase + "\"\n");
  p4(["triggers", "-i"], "Triggers:\n" + triggers.join(""));
  p4(["user", "-f", "-i"], user + "AuthMethod: perforce+2fa\n");
  p4(["passwd"], secret + "\n" + secret + "\n");
  await stopServer();
  server = startServer();
  await waitForServer();
  return secret;
}

const search = process.argv.includes("--search");
const mfa = process.argv.includes("--mfa");
let server = startServer();
try {
  await waitForServer();
  if (process.argv.includes("--diff")) {
    createClient();
    const { comparePreviews } = await import("./compare-p4.mjs");
    await comparePreviews(root, p4);
  } else {
    if (search) await seedSearch();
    else env.P4RROT_TEST_PASSWORD = await (mfa ? seedMfa() : seedWorkspace());
    const test = spawn("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "--lib",
      search ? "bench_isolated_search" : mfa ? "isolated_perforce_mfa" : "isolated_perforce_workspace", "--", "--ignored", "--nocapture"], { env, windowsHide: true, stdio: "inherit" });
    const [code] = await once(test, "exit");
    process.exitCode = code ?? 1;
  }
} finally {
  await stopServer();
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
