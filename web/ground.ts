import type { Point } from "./motion";
import type { floorMotion } from "./feet";

export type Mark = { frame: number; points: Point[] };
export type Ground = {
  span: number;
  length: number;
  width: number;
  depth: number;
  top: number;
  gap: number;
  offset: number;
  marks: Mark[];
  fixed: boolean;
  check: Point;
  corners?: Point[];
};
export const defaults: Ground = {
  span: 4.1,
  length: 5,
  width: 4.9,
  depth: 2.93,
  top: 0.68,
  gap: 0.12,
  offset: 0,
  marks: [],
  fixed: false,
  check: [0, 2.5],
};
export function corners(g: Ground): Point[] {
  return (
    g.corners ?? [
      [-g.span / 2, 0],
      [g.span / 2, 0],
      [-g.span / 2, g.length],
      [g.span / 2, g.length],
    ]
  );
}
export function validQuad(p: Point[]) {
  if (p.length < 4) return false;
  const v = [p[0], p[1], p[3], p[2]];
  const turns = v.map(([x, y], i) => {
    const [u, w] = v[(i + 1) % 4],
      [a, b] = v[(i + 2) % 4];
    return (u - x) * (b - y) - (a - x) * (w - y);
  });
  return turns.every((t) => t > 0.001) || turns.every((t) => t < -0.001);
}
// Solve the eight constraints of a plane-to-plane homography with partial pivoting.
export function homography(src: Point[], dst: Point[]) {
  if (!validQuad(src) || !validQuad(dst)) return null;
  const m = src.slice(0, 4).flatMap(([x, y], i) => {
    const [u, v] = dst[i];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  for (let j = 0; j < 8; j++) {
    let pivot = j;
    for (let i = j + 1; i < 8; i++)
      if (Math.abs(m[i][j]) > Math.abs(m[pivot][j])) pivot = i;
    if (Math.abs(m[pivot][j]) < 1e-10) return null;
    [m[j], m[pivot]] = [m[pivot], m[j]];
    const k = m[j][j];
    m[j] = m[j].map((x) => x / k);
    for (let i = 0; i < 8; i++)
      if (i !== j) {
        const f = m[i][j];
        m[i] = m[i].map((v, c) => v - f * m[j][c]);
      }
  }
  return [...m.map((row) => row[8]), 1];
}
export function project(h: number[], [x, y]: Point): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}
export function errorAt(g: Ground, m: Mark) {
  const h = homography(m.points, corners(g));
  if (!h) return Infinity;
  if (!m.points[4]) return 0;
  const [x, y] = project(h, m.points[4]);
  return Math.hypot(x - g.check[0], y - g.check[1]);
}
export function usable(g: Ground, start: number, end: number) {
  return (
    [g.offset, ...g.check].every(Number.isFinite) &&
    g.marks.length > 0 &&
    g.marks.every(
      (m) => m.frame >= start && m.frame <= end && errorAt(g, m) <= 0.25,
    ) &&
    g.span >= 1 &&
    g.width >= 1 &&
    g.depth >= 1 &&
    g.top >= 0.25 &&
    g.length >= 0.5 &&
    g.gap >= 0
  );
}
type Sample = {
  groundPrev?: number[][] | null;
  xy?: number[][];
  q: number[];
  interpolated?: boolean;
};
function multiply(a: number[], b: number[]) {
  return a.map((_, i) =>
    [0, 1, 2].reduce(
      (v, k) => v + a[3 * Math.floor(i / 3) + k] * b[(i % 3) + 3 * k],
      0,
    ),
  );
}
function inverse([a, b, c, d, e, f]: number[]) {
  const det = a * e - b * d;
  return [
    e / det,
    -b / det,
    (b * f - e * c) / det,
    -d / det,
    a / det,
    (d * c - a * f) / det,
    0,
    0,
    1,
  ];
}
export function groundMaps(g: Ground, start: number, frames: Sample[]) {
  const maps: (number[] | null)[] = frames.map(() => null),
    dist = frames.map(() => Infinity);
  for (const mark of g.marks) {
    const k = mark.frame - start,
      base = homography(mark.points, corners(g));
    if (!base || k < 0 || k >= frames.length || errorAt(g, mark) > 0.25)
      continue;
    maps[k] = base;
    dist[k] = 0;
    for (const d of [-1, 1]) {
      let h = base;
      for (let i = k + d; i >= 0 && i < frames.length; i += d) {
        if (dist[i] <= Math.abs(k - i)) break;
        if (!g.fixed) {
          const t = frames[d === 1 ? i : i + 1].groundPrev;
          if (!t) break;
          const a = [...t.flat(), 0, 0, 1];
          h = multiply(h, d === 1 ? inverse(a) : a);
        }
        maps[i] = h;
        dist[i] = Math.abs(k - i);
      }
    }
  }
  return maps;
}
type Step = { i: number; side: number; x: number; z: number };
const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
export function route(
  g: Ground,
  start: number,
  frames: Sample[],
  feet: ReturnType<typeof floorMotion>,
  lift: number,
  fps: number,
) {
  const maps = groundMaps(g, start, frames),
    steps: Step[] = [];
  for (const side of [0, 1]) {
    let group: Step[] = [];
    function close() {
      if (group.length)
        steps.push({
          ...group[group.length >> 1],
          x: median(group.map((p) => p.x)),
          z: median(group.map((p) => p.z)),
        });
      group = [];
    }
    for (let i = 0; i < lift; i++) {
      const f = frames[i],
        h = maps[i],
        mode = feet.modes[i][side];
      if (
        !h ||
        !f.xy ||
        f.interpolated ||
        !["heel", "flat", "toe"].includes(mode)
      ) {
        close();
        continue;
      }
      const a = 29 + side,
        b = 31 + side;
      if (Math.min(f.q[a], f.q[b]) < 0.45) {
        close();
        continue;
      }
      const w = mode === "flat" ? 0.5 : mode === "toe" ? 1 : 0;
      const point = (axis: number) =>
        f.xy![a][axis] * (1 - w) + f.xy![b][axis] * w;
      const [z, y] = project(h, [point(0), point(1)]);
      if (!(y >= -0.5 && y < 45 && Math.abs(z) < 40)) {
        close();
        continue;
      }
      if (group.length && Math.hypot(group[0].x + y, group[0].z - z) > 0.65)
        close();
      group.push({ i, side, x: -y, z });
    }
    close();
  }
  steps.sort((a, b) => a.i - b.i);
  const path: (Point | null)[] = frames.map(() => null);
  const center = steps.map((p, i) => {
    const a = steps[i - 1],
      b = steps[i + 1];
    if (
      !a ||
      !b ||
      b.i - a.i > fps * 1.3 ||
      b.i === a.i ||
      maps.slice(a.i, b.i + 1).includes(null)
    )
      return p;
    const t = (p.i - a.i) / (b.i - a.i);
    return {
      ...p,
      x: (2 * p.x + a.x * (1 - t) + b.x * t) / 3,
      z: (2 * p.z + a.z * (1 - t) + b.z * t) / 3,
    };
  });
  for (let j = 1; j < center.length; j++) {
    const a = center[j - 1],
      b = center[j],
      n = b.i - a.i;
    if (
      n <= 0 ||
      n > fps * 0.85 ||
      Math.hypot(b.x - a.x, b.z - a.z) > (n / fps) * 13 + 0.45 ||
      maps.slice(a.i, b.i + 1).includes(null)
    )
      continue;
    for (let i = a.i; i <= b.i; i++) {
      const t = (i - a.i) / n;
      // Use only neighbouring supports within the same registered segment.
      const interpolate = (axis: "x" | "z") => {
        const prev = center[j - 2],
          next = center[j + 1];
        const delta = b[axis] - a[axis];
        const tangent = (p: Step, q: Step) => {
          if (
            !p ||
            !q ||
            q.i <= p.i ||
            q.i - p.i > fps * 1.3 ||
            maps.slice(p.i, q.i + 1).includes(null)
          )
            return delta;
          const slope = ((q[axis] - p[axis]) * n) / (q.i - p.i);
          return slope * delta > 0
            ? Math.sign(delta) * Math.min(Math.abs(slope), 2 * Math.abs(delta))
            : 0;
        };
        return (
          a[axis] +
          delta * t * t * (3 - 2 * t) +
          t * (1 - t) * ((1 - t) * tangent(prev, b) - t * tangent(a, next))
        );
      };
      path[i] = [interpolate("x"), interpolate("z")];
    }
  }
  const last = center.at(-1);
  if (
    last &&
    path[last.i] &&
    lift - last.i <= fps * 0.3 &&
    !maps.slice(last.i, lift).includes(null)
  )
    path.fill([last.x, last.z], last.i, lift);
  return { steps, path, maps };
}
