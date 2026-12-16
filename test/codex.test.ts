import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { CODEX_ARGS, codexDoctor, createCodexProvider, createLimiter, findCodexBin, isRateLimit, parseCodexOutput } from "../src/codex.js";
import { doctor } from "../src/config.js";

test("codex parses stdout and backs off on a rate limit", async () => {
  assert.equal(isRateLimit("HTTP 429 too many requests"), true);
  assert.equal(parseCodexOutput({ code: 0, stdout: " {\"verdict\":\"PASS\"} ", stderr: "running" }), "{\"verdict\":\"PASS\"}");
  let calls = 0;
  const llm = createCodexProvider({
    concurrency: 1,
    sleep: async () => {},
    runner: async () => {
      calls += 1;
      if (calls === 1) return { code: 1, stdout: "", stderr: "usage limit reached" };
      return { code: 0, stdout: "{\"verdict\":\"PASS\"}", stderr: "" };
    },
  });
  const res = await llm.complete({ model: "codex", system: "sys", user: "user" });
  assert.match(res.text, /PASS/);
  assert.equal(calls, 2);
});

test("codex concurrency never exceeds the cap", async () => {
  const limiter = createLimiter(2);
  let active = 0;
  let max = 0;
  await Promise.all(
    Array.from({ length: 6 }, () =>
      limiter.run(async () => {
        active += 1;
        max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 20));
        active -= 1;
      }),
    ),
  );
  assert.ok(max <= 2, `max active ${max}`);
});

test("codex skips the git repo check and surfaces stderr", async () => {
  assert.ok(CODEX_ARGS.includes("--skip-git-repo-check"));
  const llm = createCodexProvider({
    runner: async () => ({ code: 1, stdout: "", stderr: "Not inside a trusted directory and --skip-git-repo-check was not specified" }),
  });
  await assert.rejects(
    llm.complete({ model: "codex", system: "sys", user: "user" }),
    /trusted directory/,
  );
});

test("doctor finds codex on PATH and in the Windows desktop bundle", () => {
  const expected = path.posix.join("/opt/bin", "codex");
  const bin = findCodexBin({
    env: { PATH: "/opt/bin" },
    platform: "linux",
    exists: (file) => file === expected,
  });
  assert.equal(bin, expected);
  const local = "C:\\Users\\me\\AppData\\Local";
  const root = path.win32.join(local, "OpenAI", "Codex", "bin");
  const exe = path.win32.join(root, "0.177.1", "codex.exe");
  const bundled = findCodexBin({
    env: { PATH: "", LOCALAPPDATA: local },
    platform: "win32",
    exists: (file) => file === root || file === exe,
    list: (dir) => (dir === root ? ["0.177.1"] : []),
  });
  assert.equal(bundled, exe);
  assert.equal(findCodexBin({ env: { PATH: "" }, platform: "linux", exists: () => false }), null);
});

test("doctor reports codex without echoing a secret", () => {
  const text = doctor(process.env, { installed: true, loggedIn: "yes" });
  assert.match(text, /cli: installed/);
  assert.match(text, /login: yes/);
  assert.doesNotMatch(text, /sk-|auth\.json|eyJ/);
  const missing = codexDoctor({
    which: () => null,
    login: () => {
      throw new Error("should not run");
    },
  });
  assert.equal(missing.installed, false);
  assert.equal(missing.loggedIn, "unknown");
});
