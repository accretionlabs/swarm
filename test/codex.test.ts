import assert from "node:assert/strict";
import { test } from "node:test";
import { codexDoctor, createCodexProvider, createLimiter, isRateLimit, parseCodexOutput } from "../src/codex.js";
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
