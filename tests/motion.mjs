import assert from "node:assert/strict";
import { stageMotion, curve } from "../web/motion.ts";
const frames = [
  { com: [0.5, 0.6], stable: [0.1, 0.6] },
  {},
  { com: [0.5, 0.5], stable: [0.21, 0.5] },
];
const m = stageMotion(frames, 30, 1.7);
assert.ok(m.compensated);
assert.ok(m.offsets[0][0] < m.offsets[2][0]);
assert.ok(m.offsets[0][1] > m.offsets[2][1]);
assert.match(curve(m.track, 2), /^M.*Q.*L/);
assert.equal(frames[1].com, undefined);
const long = stageMotion([frames[0], ...Array(9).fill({}), frames[2]], 30, 1.7);
assert.equal(curve(long.track, 10).split("M").length, 3);
assert.equal(
  stageMotion([frames[0], { com: [0.4, 0.5] }], 30, 1.7).compensated,
  false,
);
assert.deepEqual(stageMotion([{}], 30, 1.7).offsets, [[0, 0]]);
import { floorMotion, ground, unit } from "../web/feet.ts";
const pose = {
  xy: Array.from({ length: 33 }, (_, i) => [
    0.5,
    i === 11 || i === 12 ? 0.22 : i >= 29 ? 0.8 : 0.5,
  ]),
  p: Array.from({ length: 33 }, (_, i) => [0, i >= 29 ? 0.8 : 0, 0]),
  q: Array(33).fill(1),
  com: [0.5, 0.45],
  relative: [0, 0, 0],
};
const testFrames = Array(12).fill(pose);
const data = floorMotion(
  testFrames,
  stageMotion(testFrames, 30, 1.77),
  30,
  [0, 1, 2, 6, 7, 8, 11],
  "左",
  true,
  { "2-0": "heel", "4-0": "toe", "5-0": "off" },
);
const y = (i, j) => data.offsets[i][1] + data.local[i].pts[j][1] * unit;
assert.equal(y(2, 29), ground);
assert.ok(y(2, 31) < ground);
assert.equal(y(3, 31), ground);
assert.equal(y(3, 29), ground);
assert.equal(y(4, 31), ground);
assert.ok(y(4, 29) < ground);
assert.ok(y(5, 29) < ground && y(5, 31) < ground);
assert.ok(y(7, 31) < ground);
assert.equal(pose.p[29][1], 0.8);
