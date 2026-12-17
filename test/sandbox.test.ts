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

test("the sandbox runs a program directly and keeps quoted arguments", () => {
  const parsed = sandboxCommand("node -e \"process.stdout.write('ok')\"");
  assert.equal(parsed.command, "node");
  assert.deepEqual(parsed.args, ["-e", "process.stdout.write('ok')"]);
  assert.deepEqual(sandboxCommand("node ok.js"), { command: "node", args: ["ok.js"] });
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
