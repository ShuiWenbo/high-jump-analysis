import assert from "node:assert/strict";
import { defaults, groundMaps, project, route, usable } from "../web/ground.ts";
const points = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
];
const g = { ...defaults, span: 4, marks: [{ frame: 1, points }] };
assert.ok(usable(g, 0, 9));
assert.ok(
  !usable(
    { ...g, marks: [{ frame: 1, points: [...points, [0.1, 0.1]] }] },
    0,
    9,
  ),
);
const move = {
  groundPrev: [
    [1, 0, 0.1],
    [0, 1, 0],
  ],
};
const m = groundMaps(g, 0, [{}, move, move, {}, move]);
assert.ok(Math.abs(project(m[0], [0.4, 0.5])[0]) < 1e-8);
assert.ok(Math.abs(project(m[2], [0.6, 0.5])[0]) < 1e-8);
assert.equal(m[3], null);
const f = Array.from({ length: 32 }, (_, i) => ({
  q: Array(33).fill(1),
  xy: Array(33).fill([0.3 + 0.0003 * i * i, 0.7 - 0.012 * i]),
}));
const modes = f.map((_, i) => [i % 10 === 0 ? "flat" : "off", "off"]);
const r = route({ ...g, fixed: true }, 0, f, { modes }, 31, 30);
assert.equal(r.steps.length, 4);
assert.ok(r.path[30][0] > r.path[0][0] + 3);
assert.ok(r.path[30][1] > r.path[0][1] + 2);
assert.ok(Math.abs(r.path[15][1] - (r.path[0][1] + r.path[30][1]) / 2) > 0.25);
