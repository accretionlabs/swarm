import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { admit, assembleSystem, bundledCodebook, decode, encode, evolve, loadHivemind, measureSavings, phraseOf, BUNDLED_HIVEMIND } from "../src/hivespeak.js";
import { countTokens } from "../src/tokenize.js";

const book = bundledCodebook();

test("encode and decode round-trip the seed phrases", () => {
  const plain = [
    "ROLE: drone",
    "SLICE: prior-art",
    phraseOf(book, "JNI", ""),
    phraseOf(book, "NST", ""),
    phraseOf(book, "IEL", ""),
    "DRAMA: fire-me",
  ].join("\n");
  const wire = encode(plain, book);
  assert.notEqual(wire, plain);
  assert.match(wire, /\bJNI\b/);
  assert.match(wire, /\bNST\b/);
  assert.equal(decode(wire, book), plain);
  assert.doesNotMatch(wire, /Do not invent URLs/);
});

test("codes that are not a single cheaper token are rejected", () => {
  const long = "Do not invent citations.";
  const multi = admit("DNI", long, countTokens);
  assert.equal(multi.ok, false);
  assert.match(multi.reason, /tokenizes to/);

  const pricey = admit("URL", "hi", countTokens);
  assert.equal(pricey.ok, false);
  assert.match(pricey.reason, /not cheaper/);

  const glyph = admit("🔥", long, countTokens);
  assert.equal(glyph.ok, false);

  const good = admit("DTD", long, countTokens);
  assert.equal(good.ok, true);
  assert.equal(good.codeTokens, 1);
  assert.ok(good.phraseTokens > 1);
});

test("HIVEMIND.md is the first block and evolution does not touch it", () => {
  const mind = loadHivemind("/tmp/does-not-exist-swarm");
  const before = readFileSync(BUNDLED_HIVEMIND, "utf8");
  assert.equal(mind, before);
  assert.match(before, /^We are the swarm\./);
  const system = assembleSystem(before, book);
  assert.ok(system.startsWith(before));
  assert.ok(system.indexOf("HIVESPEAK") > before.length);
  const next = evolve(book, [phraseOf(book, "JNI", ""), phraseOf(book, "JNI", ""), phraseOf(book, "JNI", "")], { prune: false });
  assert.equal(readFileSync(BUNDLED_HIVEMIND, "utf8"), before);
  assert.equal(next.generation, book.generation + 1);
  assert.ok(system.startsWith("We are the swarm."));
});

test("a sample of briefs saves tokens after the prefix is counted once", () => {
  const plains = Array.from({ length: 8 }, (_, i) =>
    [`ROLE: drone`, `SLICE: slice-${i}`, phraseOf(book, "JNI", ""), phraseOf(book, "NST", ""), phraseOf(book, "IEL", "")].join("\n"),
  );
  const savings = measureSavings(plains, book);
  assert.ok(savings.savedTokens > 0, JSON.stringify(savings));
  assert.ok(savings.savingsPct > 0);
});
