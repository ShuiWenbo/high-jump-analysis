// Display space only. Keep the measured landmarks and CSV values untouched.
export type Point = [number, number];
type Sample = {
  com?: Point;
  stable?: Point;
  relative?: number[];
  xy?: Point[];
  p?: number[][];
};
export type Track = (Point | null)[];

export function curve(points: Track, end: number, w = 1, h = 1) {
  const commands: string[] = [];
  for (let k = 0; k <= end; k++) {
    const p = points[k];
    if (!p) continue;
    const prev = points[k - 1],
      next = k < end ? points[k + 1] : null;
    const xy = (p: Point) =>
      `${(p[0] * w).toFixed(2)},${(p[1] * h).toFixed(2)}`;
    if (!prev) commands.push("M" + xy(p));
    else if (!next) commands.push("L" + xy(p));
    else
      commands.push(
        "Q" + xy(p) + " " + xy([(p[0] + next[0]) / 2, (p[1] + next[1]) / 2]),
      );
  }
  return commands.join(" ");
}

export function trajectory(
  frames: Sample[],
  key: "com" | "stable",
  fps: number,
): Track {
  const pts = frames.map((f) => f[key] || null);
  let last = -1;
  for (let k = 0; k < pts.length; k++) {
    const b = pts[k];
    if (!b) continue;
    const a = pts[last];
    if (
      a &&
      k - last <= 1 + Math.round(0.17 * fps) &&
      Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.18
    ) {
      for (let j = last + 1; j < k; j++) {
        const t = (j - last) / (k - last);
        pts[j] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
    }
    last = k;
  }
  return pts;
}

export function stageMotion(frames: Sample[], fps: number, aspect: number) {
  const image = trajectory(frames, "com", fps);
  const stable = trajectory(frames, "stable", fps);
  const compensated =
    stable.some(Boolean) && frames.every((f, k) => !f.com || stable[k]);
  const path = compensated ? stable : image;
  // Use one fixed scale for the whole clip so the camera does not follow the hips.
  const xs = path.flatMap((p) => (p ? [p[0]] : [])),
    ys = path.flatMap((p) => (p ? [p[1]] : []));
  const loX = Math.min(...xs),
    hiX = Math.max(...xs),
    loY = Math.min(...ys),
    hiY = Math.max(...ys);
  const scale = Math.min(
    218 / Math.max(0.1, (hiX - loX) * aspect),
    102 / Math.max(0.1, hiY - loY),
  );
  const track: Track = path.map((pt) =>
    pt
      ? [
          (pt[0] - (hiX + loX) / 2) * aspect * scale,
          (pt[1] - (hiY + loY) / 2) * scale,
        ]
      : null,
  );
  // Estimate only the viewport position across unreliable samples. Never draw
  // a centre-of-mass trace across long gaps or create missing joint angles.
  const offsets: Point[] = [];
  const rel: number[][] = [];
  let anchor: Point = [0, 0],
    center = [0, 0, 0];
  for (let k = 0; k < frames.length; k++) {
    anchor = track[k] ?? anchor;
    center = frames[k].relative ?? center;
    offsets.push(anchor);
    rel.push(center);
  }
  return { track, offsets, rel, compensated, image, stable };
}

// Each transform maps the previous normalized image into the current one.
type Affine = [number, number, number, number, number, number];
const identity: Affine = [1, 0, 0, 0, 1, 0];
function compose(
  [a, b, c, d, e, f]: Affine,
  [g, h, i, j, k, l]: Affine,
): Affine {
  return [
    a * g + b * j,
    a * h + b * k,
    a * i + b * l + c,
    d * g + e * j,
    d * h + e * k,
    d * i + e * l + f,
  ];
}

function blend(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function replayOverlay(
  frames: (Sample & { fromPrev?: number[][] | null; q: number[] })[],
  image: Track,
  position: number,
  showTrail: boolean,
) {
  const k = Math.floor(position),
    t = position - k;
  const a = frames[k],
    b = frames[k + 1];
  const nearest = frames[Math.round(position)];
  let xy = nearest.xy;
  const next = b?.xy;
  if (t && a.xy && next && b.fromPrev) {
    xy = a.xy.map((p, j) =>
      Math.min(a.q[j], b.q[j]) > 0.34 ? blend(p, next[j], t) : nearest.xy![j],
    );
  }
  const trail: Track = [];
  if (!showTrail) return { xy, trail, com: null };
  let matrix = identity;
  let end = k;
  let com = image[k];
  if (t) {
    const step = b.fromPrev?.flat();
    if (step && com && image[k + 1]) {
      matrix = identity.map((v, j) => v + (step[j] - v) * t) as Affine;
      com = blend(com, image[k + 1]!, t);
      trail.push(com);
    } else {
      end = Math.round(position);
      com = image[end];
    }
  }
  // Work backwards so that jumps in the timeline are independent of play order.
  // A failed registration breaks the chain, even if the athlete remains visible.
  for (let j = end; j >= 0; j--) {
    const p = image[j];
    const [a, b, c, d, e, f] = matrix;
    trail.push(p ? [a * p[0] + b * p[1] + c, d * p[0] + e * p[1] + f] : null);
    const step = frames[j].fromPrev;
    if (!step) break;
    matrix = compose(matrix, step.flat() as Affine);
  }
  trail.reverse();
  return { xy, trail, com };
}
