import assert from "node:assert/strict";
import { test } from "node:test";
import { lexicalSupport, verifyCitation, type FetchLike } from "../src/warden.js";

function fakeFetch(pages: Record<string, { status: number; body: string; url?: string }>): FetchLike {
  return async (url: string) => {
    const page = pages[url] ?? { status: 404, body: "missing" };
    return {
      ok: page.status >= 200 && page.status < 300,
      status: page.status,
      url: page.url ?? url,
      text: async () => page.body,
    };
  };
}

test("lexical support needs the claim's content words, not a vibe", () => {
  const body = "Hades uses a hub between runs. Dead Cells ties biomes to persistent upgrades.";
  assert.equal(lexicalSupport("Hades uses a hub between runs.", body), true);
  assert.equal(lexicalSupport("The average clear time is forty minutes exactly.", body), false);
  assert.equal(lexicalSupport("ok", body), false);
});

test("warden keeps a citation only when the URL resolves and supports the claim", async () => {
  const fetchImpl = fakeFetch({
    "https://example.com/mechanisms": {
      status: 200,
      body: "Hades uses a hub between runs. Dead Cells ties biomes to persistent upgrades.",
    },
    "https://example.com/missing": { status: 404, body: "not found" },
    "https://example.com/paywall": { status: 200, body: "Please sign in to continue. captcha." },
    "https://example.com/login": { status: 200, body: "welcome", url: "https://example.com/login" },
    "https://example.com/denied": { status: 401, body: "no" },
  });

  const kept = await verifyCitation(
    { url: "https://example.com/mechanisms", claim: "Hades uses a hub between runs." },
    fetchImpl,
  );
  assert.equal(kept.verified, true);

  const missing = await verifyCitation(
    { url: "https://example.com/missing", claim: "Hades uses a hub between runs." },
    fetchImpl,
  );
  assert.equal(missing.verified, false);
  assert.match(missing.reason, /404/);

  const unrelated = await verifyCitation(
    { url: "https://example.com/mechanisms", claim: "The average clear time is forty minutes exactly." },
    fetchImpl,
  );
  assert.equal(unrelated.verified, false);
  assert.match(unrelated.reason, /does not support/);

  const paywall = await verifyCitation(
    { url: "https://example.com/paywall", claim: "The average clear time is forty minutes exactly." },
    fetchImpl,
  );
  assert.equal(paywall.verified, false);
  assert.match(paywall.reason, /not bypassed/);

  const denied = await verifyCitation(
    { url: "https://example.com/denied", claim: "Hades uses a hub between runs." },
    fetchImpl,
  );
  assert.equal(denied.verified, false);
  assert.match(denied.reason, /auth/);

  const garbage = await verifyCitation({ url: "notaurl", claim: "anything at all here" }, fetchImpl);
  assert.equal(garbage.verified, false);

  const fileUrl = await verifyCitation({ url: "file:///etc/passwd", claim: "root shadow password hash" }, fetchImpl);
  assert.equal(fileUrl.verified, false);
  assert.match(fileUrl.reason, /scheme/);
});
