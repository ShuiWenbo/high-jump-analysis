import { route, type Ground } from "./ground.ts";
import type { floorMotion } from "./feet";
import type { Point } from "./motion";

export type XYZ = [number, number, number];
type Frame = {
  p?: number[][];
  q: number[];
  xy?: number[][];
  stable?: Point;
};
type Feet = ReturnType<typeof floorMotion>;
export const pad = defaultPad();
function defaultPad() {
  return { near: 0.12, far: 3.05, halfWidth: 2.45, top: 0.68, offset: 0 };
}
export const postZ = 2.05;
const clip = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * clip(t);
const median = (values: number[], fallback: number) => {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b);
  return a.length ? a[Math.floor(a.length / 2)] : fallback;
};
const smooth = (a: number[], i: number, r: number) =>
  median(a.slice(Math.max(0, i - r), i + r + 1), a[i]);

// Only use a registered background for scene travel. Raw image coordinates
// include the pan. For incomplete registration, use the phase clock instead.
function approach(frames: Frame[], lift: number) {
  const positions = frames.map((f) => f.stable?.[0] ?? NaN);
  const n = Math.max(1, Math.min(8, Math.floor(lift / 4)));
  const first = median(positions.slice(0, n), NaN);
  const end = median(positions.slice(lift - n, lift + 1), NaN);
  const delta = end - first;
  const registered =
    Number.isFinite(delta) &&
    Math.abs(delta) > 0.05 &&
    positions.slice(0, lift).filter(Number.isFinite).length >= lift * 0.6;
  const direction = registered ? Math.sign(delta) : 1;
  let prev = 0;
  const progress = positions.map((_, k) => {
    if (k >= lift) return 1;
    const t = k / lift;
    const u = (smooth(positions, k, 2) - first) / delta;
    // A monotone display prevents false backsteps from residual background drift.
    prev = Math.max(
      prev,
      registered && Number.isFinite(u) ? 0.72 * clip(u) + 0.28 * t : t,
    );
    return prev;
  });
  return { direction, registered, progress };
}

export function fieldMotion(
  frames: Frame[],
  feet: Feet,
  events: number[],
  fps: number,
  height: number,
  bar: number,
  g?: Ground,
  start = 0,
) {
  const pad = g
    ? {
        near: g.gap,
        far: g.gap + g.depth,
        top: g.top,
        halfWidth: g.width / 2,
        offset: g.offset,
      }
    : defaultPad();

  const lift = events[3],
    apex = events[5],
    end = events[6];
  const { direction, registered, progress } = approach(frames, lift);
  const ground = g ? route(g, start, frames, feet, lift, fps) : null;
  const take = ground?.path[lift - 1];
  const h = height / 100;
  const body = feet.local
    .slice(0, lift)
    .map((pose, i) => {
      if (!pose || frames[i].q[7] < 0.5 || frames[i].q[8] < 0.5) return NaN;
      return (
        (Math.max(...pose.pts.slice(29).map((p) => p[1])) -
          (pose.pts[7][1] + pose.pts[8][1]) / 2) /
        0.93
      );
    })
    .filter((v) => v > 1 && v < 2.4)
    .sort((a, b) => a - b);
  const scale = clip(
    h / (body[Math.floor(body.length * 0.85)] || 1.73),
    0.5,
    1.65,
  );
  const lengths = frames.map((f) => {
    if (!f.xy || !f.p || [11, 12, 23, 24].some((j) => f.q[j] < 0.5)) return NaN;
    const y = (j: number) => f.xy![j][1];
    return (y(23) + y(24) - y(11) - y(12)) / 2;
  });
  const torso = median(lengths.slice(Math.max(0, lift - 7), lift), NaN);
  const stable = frames.map((f) => f.stable?.[1] ?? NaN);
  const takeY = median(stable.slice(Math.max(0, lift - 2), lift + 1), NaN);
  const peakY = median(stable.slice(apex - 2, apex + 3), NaN);
  const rise = ((takeY - peakY) * 0.3 * h) / torso;
  const dt = (apex - lift) / fps;
  const timeRise = 4.905 * dt * dt;
  // The bar sets equipment height only. Never fit the jumper to a successful clearance.
  const inferred = Number.isFinite(rise) && rise > 0.04 && rise < h * 0.88;
  const amplitude = clip(
    inferred ? 0.78 * rise + 0.22 * clip(timeRise, 0.16, 1.15) : timeRise,
    0.16,
    0.75 * h,
  );
  const jointDepth = feet.local.map((p, k) =>
    p
      ? Math.max(
          0,
          ...[29, 30, 31, 32]
            .filter((j) => frames[k].q[j] > 0.34)
            .map((j) => p.pts[j][1] * scale),
        )
      : NaN,
  );
  const legHeight = median(
    jointDepth.slice(Math.max(0, lift - 6), lift),
    0.53 * h,
  );
  const finalSupport = feet.local[lift - 1]?.depth;
  const launch = Math.max(
    clip(legHeight + 0.035, 0.48 * h, 0.66 * h),
    finalSupport ? finalSupport * scale + 0.018 : 0,
    (jointDepth[lift] || 0) + 0.02,
  );

  const peak = launch + amplitude;
  // The last recorded frame can be later than first mat contact.
  const fallTime = Math.sqrt(
    (2 * Math.max(0.01, peak - pad.top - 0.14)) / 9.81,
  );
  const landing = Math.min(end, apex + Math.max(2, Math.round(fallTime * fps)));
  const run = clip((lift / fps) * 1.55, 2.35, 5.75);
  const takeoff = clip(h * 0.6, 0.7, 1.4);
  const roots: XYZ[] = [],
    joints: (XYZ[] | null)[] = [];
  const trace: (XYZ | null)[] = [];
  for (let i = 0; i < frames.length; i++) {
    const pose = feet.local[i],
      f = frames[i];
    const u = clip((i - lift) / (apex - lift));
    const v = clip((i - apex) / Math.max(1, landing - apex));
    const mapped = ground?.path[i];
    const x = mapped
      ? mapped[0]
      : i < lift
        ? mix(-run - takeoff, -takeoff, progress[i])
        : i <= apex
          ? mix(take?.[0] ?? -takeoff, 0, u)
          : mix(0, pad.near + (pad.far - pad.near) * 0.45, v);
    const z = mapped?.[1] ?? mix(take?.[1] ?? 0, pad.offset, v);
    const previous = ground?.path[Math.max(0, i - 2)],
      next = ground?.path[Math.min(lift - 1, i + 2)];
    const yaw =
      previous && next
        ? Math.atan2(next[1] - previous[1], next[0] - previous[0])
        : 0;
    const dx = (a: number, c: number) =>
      scale * (direction * a * Math.cos(yaw) + c * Math.sin(yaw));
    const dz = (a: number, c: number) =>
      scale * (direction * a * Math.sin(yaw) - c * Math.cos(yaw));

    let y: number;
    const support = pose?.depth != null;
    if (i < lift) {
      const stance = (pose?.depth ?? 0) * scale;
      // Support is constrained by the observed foot, not camera elevation.
      y = support
        ? stance
        : Math.max(
            (jointDepth[i] || 0) + 0.035,
            smooth(jointDepth, i, 2) + 0.06 || launch,
          );
    } else {
      y =
        i <= apex
          ? mix(launch, peak, 1 - (1 - u) ** 2)
          : mix(peak, pad.top + 0.14, v * v);
      if (pose && i > apex) {
        const bottom = Math.max(
          0,
          ...pose.pts.map((p, j) =>
            f.q[j] > 0.34 &&
            x + dx(p[0], p[2]) >= pad.near &&
            Math.abs(z + dz(p[0], p[2]) - pad.offset) <= pad.halfWidth
              ? p[1] * scale
              : 0,
          ),
        );
        const top = pad.top + bottom;
        y = i >= landing ? top : Math.max(top, y);
      }
      if (support && i < apex) y = pose!.depth! * scale;
    }
    const root: XYZ = [x, y, z];
    const located = !ground || (i < lift ? !!mapped : !!take);

    roots.push(root);
    trace.push(located && feet.track[i] && pose ? root : null);
    joints.push(
      located && pose
        ? pose.pts.map(
            ([a, b, c]) =>
              [x + dx(a, c), Math.max(0, y - b * scale), z + dz(a, c)] as XYZ,
          )
        : null,
    );
  }
  return {
    ground,
    pad,
    postZ: g ? g.span / 2 : postZ,
    roots,
    joints,
    trace,
    registered,
    direction,
    bar: bar / 100,
    start: ground
      ? Math.min(-1.8, ...ground.steps.map((p) => p.x))
      : -run - takeoff,
    landing,
    inferred,
  };
}
export type Field = ReturnType<typeof fieldMotion>;
