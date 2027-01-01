import assert from "node:assert/strict";
import { fieldMotion, pad } from "../web/field.ts";
import { stageMotion } from "../web/motion.ts";
import { floorMotion } from "../web/feet.ts";
const events = [0, 30, 50, 55, 60, 66, 89];
const frames = Array.from({ length: 90 }, (_, i) => ({
  xy: Array.from({ length: 33 }, (_, j) => [
    0.5,
    j === 11 || j === 12 ? 0.25 : j >= 29 ? 0.79 : 0.4,
  ]),
  p: Array.from({ length: 33 }, (_, j) => [0, j >= 29 ? 0.85 : 0, 0]),
  q: Array(33).fill(1),
  relative: [0, 0, 0],
  com: [0.5, 0.5],
  stable: [1 - i * 0.01, 0.5 - 0.17 * Math.max(0, 1 - Math.abs(66 - i) / 11)],
}));
function build(frames, bar = 160) {
  const feet = floorMotion(
    frames,
    stageMotion(frames, 30, 1.77),
    30,
    events,
    "左",
    false,
    {},
    true,
  );
  return fieldMotion(frames, feet, events, 30, 173, bar);
}
const field = build(frames);
assert(field.registered);
assert.equal(field.direction, -1);
assert.equal(field.bar, 1.6);
assert(field.roots[0][0] < field.roots[55][0] - 2);
assert.equal(field.roots[66][0], 0);
assert(field.roots[66][1] > field.roots[55][1] + 0.4);
assert(Math.abs(field.joints[52][31][1]) < 1e-6);
assert(field.joints[56][31][1] > 0);
assert(field.roots[field.landing][0] > pad.near);
assert(Math.abs(field.joints[field.landing][31][1] - pad.top) < 1e-6);
assert.deepEqual(build(frames, 195).roots, field.roots);
const panned = frames.map((f, i) => ({
  ...f,
  com: [i / 130, 0.6 - 0.003 * i],
}));
assert.deepEqual(build(panned).roots, field.roots);
const unregistered = frames.map((f) => ({ ...f, stable: undefined }));
assert(!build(unregistered).registered);
assert.deepEqual(
  build(unregistered).roots,
  build(panned.map((f) => ({ ...f, stable: undefined }))).roots,
);
const gap = frames.slice();
gap[60] = { q: Array(33).fill(0) };
const interrupted = build(gap);
assert.equal(interrupted.trace[60], null);
assert.equal(interrupted.joints[60], null);
assert(interrupted.roots.flat().every(Number.isFinite));
