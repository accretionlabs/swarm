import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUNDLED_HIVEMIND } from "../src/hivespeak.js";
import {
  breedGenes,
  crossover,
  drawGenome,
  importPack,
  loadPool,
  localMutate,
  mulberry32,
  parsePool,
  settlePool,
} from "../src/genes.js";

test("wildness 0.2 puts a wild gene on about one genome in five", () => {
  const pool = loadPool("/tmp/swarm-no-local-pool");
  const rng = mulberry32(7);
  let wild = 0;
  const n = 200;
  for (let i = 0; i < n; i++) if (drawGenome(pool, 0.2, rng).wild) wild += 1;
  assert.ok(wild > 20 && wild < 70, `wild draws ${wild}/${n}`);
});

test("crossover keeps genes from both parents and mutation can record a failure", () => {
  const pool = parsePool(readFileSync(new URL("../genepool.seed.json", import.meta.url), "utf8"));
  const child = crossover(["g-cross-check", "g-forums"], ["g-three", "g-primary"], mulberry32(3));
  assert.ok(child.length >= 1);
  assert.ok(child.every((id) => ["g-cross-check", "g-forums", "g-three", "g-primary"].includes(id)));
  const before = readFileSync(BUNDLED_HIVEMIND, "utf8");
  let roll = 0;
  const mutated = localMutate(pool, ["g-cross-check", "g-forums"], () => (roll++ === 0 ? 0.9 : 0.2), "primary-sources: no evidence");
  assert.equal(readFileSync(BUNDLED_HIVEMIND, "utf8"), before);
  assert.ok(mutated.created);
  assert.match(mutated.created.text, /no evidence/);
});

test("a wild gene that verifies joins the conventional pool and keeps its origin", () => {
  const pool = parsePool(readFileSync(new URL("../genepool.seed.json", import.meta.url), "utf8"));
  const broke = settlePool(pool, [{ geneIds: ["g-last-hope"], fired: false, heldOut: 40 }]);
  assert.deepEqual(broke, ["g-last-hope"]);
  const gene = pool.genes.find((g) => g.id === "g-last-hope");
  assert.equal(gene?.pool, "conventional");
  assert.equal(gene?.wildOrigin, true);
  const stillWild = parsePool(readFileSync(new URL("../genepool.seed.json", import.meta.url), "utf8"));
  settlePool(stillWild, [{ geneIds: ["g-unhinged"], fired: true, heldOut: 0 }]);
  assert.equal(stillWild.genes.find((g) => g.id === "g-unhinged")?.pool, "wild");
});

test("import adds genes and does not duplicate ids", () => {
  const pool = parsePool('{"version":1,"genes":[{"id":"g-a","text":"A","pool":"conventional","family":"method","parents":[],"generation":1,"uses":0,"wins":0,"fires":0,"fitness":0}]}');
  importPack(pool, '{"version":1,"genes":[{"id":"g-a","text":"A","pool":"conventional","family":"method","parents":[],"generation":1,"uses":0,"wins":0,"fires":0,"fitness":0},{"id":"g-b","text":"B","pool":"wild","family":"emotion","parents":[],"generation":1,"uses":0,"wins":0,"fires":0,"fitness":0,"wildOrigin":true}]}');
  assert.deepEqual(pool.genes.map((g) => g.id), ["g-a", "g-b"]);
});

test("breeding a genome composes a prompt without touching the hive mind file", () => {
  const pool = loadPool("/tmp/swarm-no-local-pool");
  const before = readFileSync(BUNDLED_HIVEMIND, "utf8");
  const bred = breedGenes([["g-cross-check"], ["g-forums"]], pool, "roguelikes", "mechanisms", 0, mulberry32(4), "");
  assert.match(bred.prompt, /Cite only what you were given or fetched/);
  assert.ok(bred.geneIds.length >= 1);
  assert.equal(readFileSync(BUNDLED_HIVEMIND, "utf8"), before);
});
