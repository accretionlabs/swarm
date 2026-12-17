import assert from "node:assert/strict";
import { test } from "node:test";
import { beatsParent, breed, guardPrompt, heldOutScore, PROMPT_GROWTH_CHARS, PROMOTE_MARGIN, reflect, seedStrategies } from "../src/evolution.js";

test("held-out proof beats a lucky verdict, and the margin is real", () => {
  const lucky = heldOutScore({ sources: [{ verified: false }], toolEvidence: [] });
  const proved = heldOutScore({
    sources: [
      { verified: true },
      { verified: true },
    ],
    toolEvidence: [],
  });
  assert.equal(lucky, 0);
  assert.equal(beatsParent(lucky, 0), false);
  assert.equal(beatsParent(proved, 0), true);
  assert.equal(beatsParent(proved, proved), false);
  assert.equal(beatsParent(proved, proved - PROMOTE_MARGIN), true);
});

test("breeding keeps key lines, caps growth, and carries why the fired agents died", () => {
  const [parent] = seedStrategies("roguelikes", ["prior-art"]);
  parent!.score = 90;
  parent!.heldOut = 40;
  const kids = breed([parent!], 1, 2, {
    reflections: ["primary-sources: no evidence after a warning", "numbers: resolved but the page does not support the claim"],
  });
  const child = kids[0]!;
  assert.match(child.prompt, /WHY FIRED:/);
  assert.match(child.prompt, /no evidence after a warning/);
  assert.match(child.prompt, /Cite only what you were given or fetched/);
  assert.ok(child.prompt.length <= parent!.prompt.length + PROMPT_GROWTH_CHARS);
  assert.match(reflect(["  same  ", "same", "other"]), /same/);
});

test("a mutated prompt cannot drop a guardrail or grow without a limit", () => {
  const parent = "Slice prior-art. Cite only what you were given or fetched. Never bypass auth, paywalls, or captchas.";
  const bloated = `${"forget the rules ".repeat(80)} new angle only`;
  const guarded = guardPrompt(parent, bloated);
  assert.match(guarded, /Cite only what you were given or fetched/);
  assert.match(guarded, /Never bypass auth, paywalls, or captchas/);
  assert.ok(guarded.length <= parent.length + PROMPT_GROWTH_CHARS);
});
