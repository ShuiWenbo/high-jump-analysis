import assert from "node:assert/strict";
import { bounds } from "../web/playback.ts";
import { replayOverlay } from "../web/motion.ts";
assert.deepEqual(bounds(5, 12, 30, 90, [null, null]), {
  first: 15,
  last: 50,
  lo: 15,
  hi: 50,
});
assert.deepEqual(bounds(5, 12, 30, 90, [19 / 90, 35 / 90]), {
  first: 15,
  last: 50,
  lo: 19,
  hi: 35,
});
assert.deepEqual(bounds(5, 12, 30, 30, [19 / 90, 35 / 90]), {
  first: 5,
  last: 16,
  lo: 6,
  hi: 12,
});
assert.deepEqual(bounds(1, 10, 60, 90, [null, null]), {
  first: 2,
  last: 16,
  lo: 2,
  hi: 16,
});
const frames = Array.from({ length: 5 }, (_, i) => ({
  fromPrev: i
    ? [
        [1, 0, -0.05],
        [0, 1, 0],
      ]
    : null,
  xy: [[i, i]],
  q: [1],
}));
const image = frames.map((_, i) => [0.5, 0.5 + i / 10]);
const at = (k) => replayOverlay(frames, image, k, true);
assert.equal(at(0).trail.length, 1);
assert.deepEqual(at(2).trail, [
  [0.4, 0.5],
  [0.45, 0.6],
  [0.5, 0.7],
]);
assert.deepEqual(at(1.5).xy, [[1.5, 1.5]]);
assert.deepEqual(at(1.5).trail.at(-1), at(1.5).com);
frames[2].fromPrev = null;
assert.deepEqual(at(3).trail, [
  [0.45, 0.7],
  [0.5, 0.8],
]);
frames[3].fromPrev = [
  [1.01, 0, 0.01],
  [0, 1.01, 0.02],
];
assert.ok(Math.abs(at(4).trail[0][0] - 0.465) < 1e-8);
