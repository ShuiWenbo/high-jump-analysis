import type { Point, Track } from "./motion";
export type Mode = "heel" | "toe" | "flat" | "off" | "unknown";
export type Edits = Record<string, Mode>;
export const names = {
  heel: "后跟",
  toe: "前掌",
  flat: "全掌",
  off: "离地",
  unknown: "不确定",
};
type Frame = {
  com?: Point;
  stable?: Point;
  xy?: number[][];
  p?: number[][];
  q: number[];
  relative?: number[];
  interpolated?: boolean;
};
type Motion = { offsets: Point[]; track: Track; rel: number[][] };
export const ground = 94;
export const unit = 89;
const contact = (m: Mode) => m === "toe" || m === "flat" || m === "heel";
function sole(f: Frame, s: number) {
  const heel = 29 + s,
    toe = 31 + s;
  if (!f.xy || !f.p || Math.min(f.q[heel], f.q[toe]) < 0.35) return;
  const y = f.xy[heel][1],
    t = f.xy[toe][1];
  const hip = (f.xy[23][1] + f.xy[24][1]) / 2;
  const shoulder = (f.xy[11][1] + f.xy[12][1]) / 2;
  const scale = Math.max(0.035, Math.abs(hip - shoulder));
  const mode: Mode =
    Math.abs(y - t) < scale * 0.125 ? "flat" : y > t ? "heel" : "toe";
  return {
    low: Math.max(y, t),
    mode,
    scale,
    extension: (Math.max(y, t) - hip) / scale,
  };
}

// Estimate support from a local envelope in image space. Changing perspective
// and camera motion make a single constant image-space floor inappropriate.
export function floorMotion(
  frames: Frame[],
  motion: Motion,
  fps: number,
  events: number[],
  leg: string,
  confirmed: boolean,
  edits: Edits,
  airbornePhase = false,
) {
  const feet = frames.map((f) => [sole(f, 0), sole(f, 1)]);
  const radius = Math.max(2, Math.round(0.09 * fps));
  const side = "左右".indexOf(leg);
  const lift = events[3],
    plant = events[2];
  const modes = frames.map((f, i) =>
    feet[i].map((foot, s): Mode => {
      const manual = edits[i + "-" + s];
      if (manual) return manual;
      if (!foot || f.interpolated || Math.min(f.q[29 + s], f.q[31 + s]) < 0.5)
        return "unknown";
      if ((confirmed || airbornePhase) && i >= lift) return "off";
      if (confirmed && side !== -1 && i >= plant && i < lift)
        return s === side ? foot.mode : "off";
      if (foot.extension < 0.95) return "off";
      const other = feet[i][1 - s];
      if (other && other.low > foot.low + 0.08 * foot.scale) return "off";
      let bottom = foot.low;
      for (
        let j = Math.max(0, i - radius);
        j <= Math.min(i + radius, feet.length - 1);
        j++
      )
        if (feet[j][s]) bottom = Math.max(bottom, feet[j][s]!.low);
      return bottom - foot.low <= 0.21 * foot.scale ? foot.mode : "off";
    }),
  );
  // Suppress isolated one-frame losses between two supports on the same foot.
  for (let i = 1; i < frames.length - 1; i++)
    for (let s = 0; s < 2; s++) {
      if (
        !edits[i + "-" + s] &&
        i < lift &&
        modes[i][s] === "off" &&
        contact(modes[i - 1][s]) &&
        contact(modes[i + 1][s]) &&
        feet[i][s]
      )
        modes[i][s] = "flat";
    }
  const local = frames.map((f, i) => {
    if (!f.p) return null;
    const center = motion.rel[i];
    const pts = f.p.map((p) => p.map((v, d) => v - center[d]));
    const contacts: number[] = [];
    for (let s = 0; s < 2; s++) {
      const mode = modes[i][s];
      if (!contact(mode) || !feet[i][s]) continue;
      const heel = pts[29 + s],
        toe = pts[31 + s];
      // Match foot pitch to observed heel/toe order without changing raw measurements.
      const depth = Math.max(heel[1], toe[1]);
      const delta = Math.max(0.028, Math.min(0.17, Math.abs(heel[1] - toe[1])));
      heel[1] = depth - (mode === "toe" ? delta : 0);
      toe[1] = depth - (mode === "heel" ? delta : 0);
      contacts.push(depth);
    }
    return { pts, depth: contacts.length ? Math.max(...contacts) : null };
  });
  const offsets: Point[] = [],
    track: Track = [];
  const reference = local.map((pose, k) =>
    pose?.depth != null
      ? ground - unit * pose.depth - motion.offsets[k][1]
      : null,
  );
  const base = reference
    .filter((x): x is number => x !== null)
    .sort((a, b) => a - b);
  const bias = base.length ? base[base.length >> 1] : 0;
  // Infer vertical travel from the video height near takeoff rather than
  // compressing the jump to fit an entire run-up horizontally.
  const ref = frames[Math.max(0, lift - 1)];
  const launch = feet[Math.max(0, lift - 1)]?.[Math.max(0, side)];
  const useLift =
    lift > 0 &&
    lift < events[5] &&
    launch &&
    ref?.com &&
    events[3] - events[2] < fps * 0.4;
  const y0 =
    local[lift - 1]?.depth != null
      ? ground - unit * local[lift - 1]!.depth!
      : bias + motion.offsets[lift - 1][1];
  for (let i = 0; i < frames.length; i++) {
    const pose = local[i],
      [x, y] = motion.offsets[i];
    let centerY = y + bias;
    if (useLift && i >= lift && frames[i].com) {
      const here = frames[i],
        stabilized = ref.stable && here.stable;
      const rise = stabilized
        ? ref.stable![1] - here.stable![1]
        : ref.com![1] - here.com![1];
      centerY = Math.max(
        -71,
        Math.min(42, y0 - (rise * unit * 0.52) / launch.scale),
      );
    }
    if (pose) {
      if (pose.depth !== null) centerY = ground - unit * pose.depth;
      else {
        // Preserve upward travel and prevent a non-supporting foot clipping through the grid.
        const lowest = [29, 30, 31, 32]
          .filter((j) => frames[i].q[j] > 0.34)
          .map((j) => pose.pts[j][1]);
        if (lowest.length)
          centerY = Math.min(centerY, ground - unit * Math.max(...lowest) - 4);
      }
      for (let s = 0; s < 2; s++) {
        if (!feet[i][s]) continue;
        const delta =
          (ground - centerY) / unit -
          Math.max(pose.pts[29 + s][1], pose.pts[31 + s][1]);
        const shift = contact(modes[i][s]) ? delta : Math.min(0, delta - 0.035);
        for (const j of [27 + s, 29 + s, 31 + s]) pose.pts[j][1] += shift;
      }
    }
    offsets.push([x, centerY]);
    track.push(motion.track[i] ? [x, centerY] : null);
  }
  return { modes, local, offsets, track };
}
