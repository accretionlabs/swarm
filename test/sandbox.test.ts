import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { execInSandbox, resolveInSandbox, sandboxCommand, writeInSandbox } from "../src/sandbox.js";

test("sandbox writes stay inside and escapes throw", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "swarm-box-"));
  const target = await writeInSandbox(root, "nested/hello.txt", "hi");
  assert.equal(await readFile(target, "utf8"), "hi");
  assert.equal(resolveInSandbox(root, "nested/hello.txt"), target);
  assert.throws(() => resolveInSandbox(root, "../outside.txt"), /escapes sandbox/);
  assert.throws(() => resolveInSandbox(root, "/etc/passwd"), /escapes sandbox/);
});

test("the sandbox shell is sh on unix and cmd on windows", () => {
  const unix = sandboxCommand("node -e \"process.stdout.write('ok')\"", "linux");
  assert.equal(unix.command, "sh");
  assert.deepEqual(unix.args[0], "-c");
  const script = "node -e \"process.stdout.write('ok')\"";
  const win = sandboxCommand(script, "win32");
  assert.match(win.command, /cmd\.exe$/i);
  assert.deepEqual(win.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(win.args[3], `"${script}"`);
  assert.doesNotMatch(win.command, /^sh$/);
});

test("shell denylist refuses curl and publish", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "swarm-box-"));
  const curl = await execInSandbox(root, "curl https://example.com");
  assert.equal(curl.code, 126);
  const publish = await execInSandbox(root, "npm publish");
  assert.equal(publish.code, 126);
  const ok = await execInSandbox(root, "node -e \"process.stdout.write('ok')\"");
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /ok/);
});
