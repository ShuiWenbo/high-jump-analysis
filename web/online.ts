import { homography, project } from "./ground";
import type { Point } from "./motion";

async function video(src: string) {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(Error("此浏览器无法解码视频，请导入 H.264 MP4"));
    v.src = src;
  });
  return v;
}
async function seek(v: HTMLVideoElement, i: number, fps: number) {
  const t = (i + 0.05) / fps;
  if (t >= v.duration || v.currentTime === t) return;
  await new Promise<void>((ok, no) => {
    v.onseeked = () => ok();
    v.onerror = () => no(Error("无法读取视频帧"));
    v.currentTime = t;
  });
}
// Read the video sample count without decoding or uploading the source.
export async function metadata(file: File, src: string) {
  const v = await video(src),
    duration = v.duration;
  let n = 0;
  async function boxes(a: number, end: number): Promise<boolean> {
    let track = false;
    while (a + 16 <= end) {
      const b = new DataView(await file.slice(a, a + 24).arrayBuffer());
      const size =
        b.getUint32(0) === 1 ? Number(b.getBigUint64(8)) : b.getUint32(0);
      const type = String.fromCharCode(...new Uint8Array(b.buffer, 4, 4));
      if (size < 8 || a + size > end) break;
      if (type === "hdlr") track = b.getUint32(16) === 0x76696465;
      if (type === "stsz") {
        n = b.getUint32(16);
        return true;
      }
      if (
        ["moov", "trak", "mdia", "stbl"].includes(type) ||
        (type === "minf" && track)
      ) {
        if (await boxes(a + 8, a + size)) return true;
      }
      a += size;
    }
    return false;
  }
  await boxes(0, file.size);
  if (!n || !isFinite(duration) || n / duration < 1 || n / duration > 500)
    throw Error("无法读取帧率，请导入常规 MP4 视频");
  const rate = n / duration;
  const standard = [
    24,
    25,
    30,
    50,
    60,
    90,
    120,
    240,
    24000 / 1001,
    30000 / 1001,
    60000 / 1001,
  ].sort((a, b) => Math.abs(a - rate) - Math.abs(b - rate))[0];
  const fps = Math.abs(n / standard - duration) < 0.001 ? standard : rate;
  return { duration: n / fps, fps };
}
function canvas(width: number, height: number) {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  return el.getContext("2d", { willReadFrequently: true })!;
}
export async function encode(src: string, fps: number, duration: number) {
  if (!window.VideoEncoder)
    throw Error("此浏览器缺少 WebCodecs，请用 Chrome 打开 90 fps 回放");
  const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
  const v = await video(src),
    scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)),
    w = Math.round((v.videoWidth * scale) / 2) * 2,
    h = Math.round((v.videoHeight * scale) / 2) * 2;
  const target = new ArrayBufferTarget();
  const mux = new Muxer({
    target,
    video: { codec: "avc", width: w, height: h },
    fastStart: "in-memory",
  });
  let err: Error | undefined;
  const enc = new VideoEncoder({
    output: (chunk, meta) => mux.addVideoChunk(chunk, meta),
    error: (e) => (err = e),
  });
  enc.configure({
    codec: "avc1.42002a",
    width: w,
    height: h,
    bitrate: 5500000,
    framerate: 90,
    latencyMode: "realtime",
  });
  let a = canvas(w, h),
    b = canvas(w, h);
  const out = canvas(w, h);
  a.drawImage(v, 0, 0, w, h);
  let j = 0;
  try {
    for (let i = 0; i < Math.round(duration * fps); i++) {
      await seek(v, i + 1, fps);
      b.drawImage(v, 0, 0, w, h);
      while ((j * fps) / 90 < i + 1 - 1e-7) {
        if (err) throw err;
        out.globalAlpha = 1;
        out.drawImage(a.canvas, 0, 0);
        out.globalAlpha = Math.max(0, Math.min(1, (j * fps) / 90 - i));
        out.drawImage(b.canvas, 0, 0);
        const f = new VideoFrame(out.canvas, {
          timestamp: Math.round((j * 1e6) / 90),
          duration: 11111,
        });
        enc.encode(f, { keyFrame: j % 45 === 0 });
        f.close();
        j++;
        if (enc.encodeQueueSize > 12) await enc.flush();
      }
      [a, b] = [b, a];
    }
    await enc.flush();
    mux.finalize();
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    if (enc.state !== "closed") enc.close();
  }
}
// Robust displacement of textured image patches, excluding the tracked person.
function drift(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  person?: Point,
  floor = false,
) {
  const samples: Point[] = [];
  for (let y = floor ? 96 : 16; y < 132; y += 14)
    for (let x = 18; x < 240; x += 19) {
      if (person && Math.abs(person[0] - x / 256) < 0.11) continue;
      const idx = (y * 256 + x) * 4 + 1;
      if (
        Math.abs(a[idx - 8] - a[idx + 8]) +
          Math.abs(a[idx - 2048] - a[idx + 2048]) <
        10
      )
        continue;
      let best = Infinity,
        dx = 0,
        dy = 0;
      for (let u = -12; u <= 12; u++)
        for (let v = -7; v <= 7; v++) {
          let cost = 0.02 * (u * u + v * v);
          for (let r = -2; r <= 2; r++)
            for (let c = -2; c <= 2; c++) {
              const i = idx + (r * 256 + c) * 4;
              cost += Math.abs(a[i] - b[i + (v * 256 + u) * 4]);
            }
          if (cost < best) {
            best = cost;
            dx = u;
            dy = v;
          }
        }
      if (best < 520) samples.push([dx, dy]);
    }
  if (samples.length < 5) return null;
  const mid = (j: number) =>
    samples.map((p) => p[j]).sort((a, b) => a - b)[samples.length >> 1];
  const x = mid(0),
    y = mid(1);
  const ok = samples.filter(([u, v]) => Math.hypot(u - x, v - y) < 1.6);
  if (ok.length < samples.length * 0.5) return null;
  return [
    [1, 0, x / 256],
    [0, 1, y / 144],
  ];
}
// FreeMoCap SkellyForge body mass model, expanded to the 33 detected landmarks.
const mass = [
  0, 0, 0, 0, 0, 0, 0, 0.0405, 0.0405, 0, 0, 0.140042, 0.140042, 0.021328,
  0.021328, 0.009844, 0.009844, 0, 0, 0.003036, 0.003036, 0, 0, 0.18095,
  0.18095, 0.0696655, 0.0696655, 0.0273845, 0.0273845, 0, 0, 0.00725, 0.00725,
];
function metrics(p: number[][], q: number[]) {
  const angle = (a: number[], b: number[], c: number[]) => {
    const u = a.map((x, i) => x - b[i]),
      v = c.map((x, i) => x - b[i]);
    const d =
      u.reduce((s, x, i) => s + x * v[i], 0) /
      (Math.hypot(...u) * Math.hypot(...v));
    return Number.isFinite(d)
      ? Math.round((Math.acos(Math.max(-1, Math.min(1, d))) * 1800) / Math.PI) /
          10
      : null;
  };
  const a: Record<string, number | null> = {};
  [
    [23, 25, 27],
    [11, 23, 25],
    [25, 27, 31],
    [13, 11, 23],
    [11, 13, 15],
  ].forEach((ids, k) => {
    for (const j of [0, 1]) {
      const [x, y, z] = ids.map((i) => i + j);
      a["左右"[j] + "膝髋踝肩肘"[k]] =
        Math.min(q[x], q[y], q[z]) >= 0.5 ? angle(p[x], p[y], p[z]) : null;
    }
  });
  const mid = (i: number) => p[i].map((x, j) => (x + p[i + 1][j]) / 2);
  a.躯干 =
    Math.min(q[11], q[12], q[23], q[24]) >= 0.5
      ? angle(
          mid(11),
          mid(23),
          mid(23).map((x, i) => (i === 1 ? x - 1 : x)),
        )
      : null;
  return a;
}
export async function analyze(
  src: string,
  fps: number,
  cfg: any,
  report: (n: number) => void,
) {
  const v = await video(src);
  const { FilesetResolver, PoseLandmarker } =
    await import("@mediapipe/tasks-vision");
  const asset = new URL("./runtime/", document.baseURI).href;
  const detector = await PoseLandmarker.createFromOptions(
    await FilesetResolver.forVisionTasks(asset.slice(0, -1)),
    {
      baseOptions: { modelAssetPath: asset + "pose.task" },
      numPoses: 4,
      minPoseDetectionConfidence: 0.32,
      minPosePresenceConfidence: 0.32,
    },
  );
  const frames: any[] = [],
    failedMarks: number[] = [],
    small = canvas(256, 144);
  let old: Uint8ClampedArray | undefined, center: Point | undefined;
  const crop = canvas(512, 512);
  try {
    for (let i = cfg.start; i <= cfg.end; i++) {
      await seek(v, i, fps);
      const mark = cfg.marks.find((m: any) => m.frame === i);
      if (mark) center = [mark.x, mark.y];
      small.drawImage(v, 0, 0, 256, 144);
      const pixels = small.getImageData(0, 0, 256, 144).data;
      const f: any = {
        q: Array(33).fill(0),
        a: metrics([], Array(33).fill(0)),
        fromPrev: old ? drift(old, pixels, center) : null,
      };
      if (cfg.ground && !cfg.ground.fixed)
        f.groundPrev = old ? drift(old, pixels, center, true) : null;
      old = pixels;
      const w = v.videoWidth,
        h = v.videoHeight;
      let size = center ? Math.min(w, h * 0.65) : 0;
      const left = center
          ? Math.max(0, Math.min(w - size, center[0] * w - size / 2))
          : 0,
        top = center
          ? Math.max(0, Math.min(h - size, center[1] * h - size / 2))
          : 0;
      if (size) crop.drawImage(v, left, top, size, size, 0, 0, 512, 512);
      let poses = detector.detect(size ? crop.canvas : v);
      if (!poses.landmarks.length && size) {
        size = 0;
        poses = detector.detect(v);
      }
      let best = Infinity;
      poses.landmarks.forEach((pts, k) => {
        const xy = pts.map(({ x, y }) =>
          size ? [(left + x * size) / w, (top + y * size) / h] : [x, y],
        );
        const pos = [0, 1].map((d) =>
          [11, 12, 23, 24].reduce((s, j) => s + xy[j][d] / 4, 0),
        ) as Point;
        const score = center
          ? Math.hypot(pos[0] - center[0], pos[1] - center[1])
          : -Math.abs(xy[11][1] - xy[23][1]);
        if (score >= best || score > 0.24) return;
        best = score;
        f.xy = xy;
        f.q = pts.map((p) => p.visibility);
        f.p = poses.worldLandmarks[k].map(({ x, y, z }) => [x, y, z]);
        f.center = pos;
      });
      if (f.xy) {
        center = f.center;
        delete f.center;
        f.a = metrics(f.p, f.q);
        const weights = mass.map((m, j) => (f.q[j] >= 0.5 ? m : 0)),
          total = weights.reduce((s, x) => s + x, 0);
        const avg = (pts: number[][]) =>
          pts[0].map(
            (_, d) => weights.reduce((s, w, j) => s + w * pts[j][d], 0) / total,
          );
        if (total >= 0.9) {
          f.com = avg(f.xy);
          f.relative = avg(f.p);
        }
      } else if (mark) failedMarks.push(i);
      frames.push(f);
      report(Math.round((98 * frames.length) / (cfg.end - cfg.start + 1)));
    }
  } finally {
    detector.close();
  }
  if (!frames.some((f) => f.xy))
    throw Error("未找到运动员，请重新点选清晰的躯干位置");
  const h = homography(cfg.points, [
    [0, 1],
    [1, 1],
    [0, 0],
    [1, 0],
  ]);
  const anchor = cfg.cal - cfg.start;
  let registered = 0;
  for (const d of [1, -1]) {
    let x = 0,
      y = 0;
    for (let i = anchor; i >= 0 && i < frames.length; i += d) {
      const f = frames[i];
      if (i !== anchor) {
        const step = frames[d === 1 ? i : i + 1].fromPrev;
        if (!step) break;
        x -= step[0][2] * d;
        y -= step[1][2] * d;
      }
      if (d < 0 && i === anchor) continue;
      registered++;
      if (f.com) {
        f.stable = [f.com[0] + x, f.com[1] + y];
        if (h) {
          const [u, v] = project(h, f.stable);
          if (u >= 0 && u <= 1 && v >= 0 && v < 1.5)
            f.projected = +(v * cfg.bar).toFixed(1);
        }
      }
    }
  }
  const end = frames.length - 1;
  let apex = Math.max(5, Math.floor(end * 0.8)),
    min = Infinity;
  for (let i = Math.max(5, Math.floor(end * 0.3)); i < end; i++) {
    const y = (frames[i].stable ?? frames[i].com)?.[1];
    if (y < min) {
      apex = i;
      min = y;
    }
  }
  const lift = Math.max(3, apex - Math.round(0.32 * fps)),
    plant = Math.max(2, lift - Math.max(1, Math.round(0.15 * fps)));
  const events = [
    0,
    Math.max(1, plant - Math.max(1, Math.round(0.23 * fps))),
    plant,
    lift,
    Math.max(lift + 1, Math.floor((lift + apex) / 2)),
    apex,
    end,
  ];
  return {
    frames,
    events,
    failedMarks,
    leg: cfg.leg === "自动" ? "待确认" : cfg.leg,
    reliable: false,
    coverage: Math.round((100 * registered) / frames.length),
  };
}
