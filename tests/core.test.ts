import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Asset } from "../src/lib/db";
import { planClipDurations } from "../src/lib/models";
import { parseScript } from "../src/lib/parser";
import { selectRefs, visualStyle } from "../src/lib/prompts";
import { buildTimeline } from "../src/lib/timeline";
import { defaultsFromStyle, detectTransition, sceneTransition } from "../src/lib/transitions";

test("parses the sample script: 11 scenes, montage shots, visual direction", () => {
  const r = parseScript(readFileSync(new URL("../samples/veteran.txt", import.meta.url), "utf8"));
  assert.equal(r.scenes.length, 11);
  assert.equal(r.scenes[0].vo, "A year in, the belt was tight.");
  assert.equal(r.scenes[8].shots.length, 4);
  assert.match(r.scenes[8].context, /montage/i);
  assert.match(r.scenes[8].context, /Montage transitions are quick/);
  assert.match(r.direction, /Character consistency/);
  assert.deepEqual(r.warnings, []);
});

test("parser tolerates markdown and alternate labels", () => {
  const r = parseScript(`## Scene 1: Hook\n**VO:** "Hello there"\n**Visual:** A dog runs.\nTransition: whip pan\n\nScene 2 - Close\nVoiceover: Bye.\nVisuals: Sunset.`);
  assert.equal(r.scenes.length, 2);
  assert.equal(r.scenes[0].vo, "Hello there");
  assert.equal(r.scenes[0].transition, "whip pan");
  assert.equal(r.scenes[1].visual, "Sunset.");
});

test("timeline pieces tile the whole timeline exactly", () => {
  const t = buildTimeline([
    { shotId: "a", duration: 3.37, transitionOut: "crossfade" },
    { shotId: "b", duration: 1.1, transitionOut: "cut" },
    { shotId: "c", duration: 2.05, transitionOut: "whip" },
    { shotId: "d", duration: 4, transitionOut: "dissolve" },
  ]);
  const sum = t.pieces.reduce((n, p) => n + p.frames, 0);
  assert.equal(sum, t.totalFrames);
  assert.ok(t.pieces.every((p) => p.frames > 0));
  for (let i = 0; i < t.needed.length; i++) assert.ok(t.needed[i] > 0);
});

test("clip durations respect model limits", () => {
  assert.deepEqual(planClipDurations(2.1, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]), [3]);
  assert.deepEqual(planClipDurations(21.3, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]), [15, 7]);
  assert.deepEqual(planClipDurations(6, [5, 10]), [10]);
  assert.deepEqual(planClipDurations(12, [5, 10]), [10, 5]);
});

test("transition keywords", () => {
  assert.equal(detectTransition("whip pans between scenes"), "whip");
  assert.equal(detectTransition("fade to black"), "fadeblack");
  assert.deepEqual(defaultsFromStyle("Warm. Dissolves between scenes, quick cuts in montages."), { scene: "dissolve", shot: "cut" });
  assert.equal(sceneTransition(null, "Cut to a diner at night.", "crossfade"), "cut");
  assert.equal(sceneTransition(null, "Transition into a nostalgic flashback.", "cut"), "dissolve");
  assert.equal(visualStyle("Pixar 3D, warm. Dissolves between scenes"), "Pixar 3D, warm.");
});

test("reference images are matched by keywords / always", () => {
  const a = (o: Partial<Asset>): Asset => ({ id: o.label!, project_id: null, kind: "character", label: "", keywords: "", always: false, url: "", content_type: "", duration: null, created_at: "", ...o });
  const assets = [a({ label: "Rex", keywords: "dog, german shepherd" }), a({ label: "kit", kind: "product", always: true }), a({ label: "veteran", keywords: "veteran, he" })];
  const picked = selectRefs("The veteran walks with his golden-brown German Shepherd.", assets, 16).map((x) => x.label);
  assert.deepEqual(picked, ["kit", "Rex", "veteran"]);
  assert.deepEqual(selectRefs("A sunset over the river.", assets, 16).map((x) => x.label), ["kit"]);
});
