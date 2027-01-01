import React, { useMemo, useState, useRef } from "react";
import { Vector3 } from "three";
import type { Ground } from "./ground";
import { fieldMotion, type XYZ, type Field } from "./field";
import { names, type floorMotion } from "./feet";
import { curve } from "./motion";

type Camera = { yaw: number; pitch: number; zoom: number; detail: boolean };
const initial: Camera = { yaw: 0.46, pitch: 0.31, zoom: 1, detail: false };
const presets: [string, number, number][] = [
  ["斜侧", 0.46, 0.31],
  ["侧面", 0, 0.04],
  ["正面", Math.PI / 2, 0.16],
  ["背面", -Math.PI / 2, 0.16],
  ["俯视", 0, Math.PI / 2],
];

// Orthographic field camera. Framing uses fixed dimensions, never the current pose.
function camera(field: Field, view: Camera) {
  const { yaw, pitch, zoom, detail } = view;
  const { pad, postZ } = field;
  const cx = detail ? 0.22 : (field.start + pad.far) / 2;
  const right = new Vector3(Math.cos(yaw), 0, Math.sin(yaw)).multiplyScalar(
    field.direction,
  );
  const depth = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
  const up = new Vector3(0, Math.cos(pitch), 0).addScaledVector(
    depth,
    -Math.sin(pitch),
  );
  const forward = new Vector3()
    .crossVectors(right, up)
    .multiplyScalar(field.direction);
  const bounds: XYZ[] = [];
  for (const z of [-1, 1]) {
    for (const y of [0, Math.max(field.bar + 0.85, 2.67)]) {
      bounds.push([detail ? -1.72 : field.start - 0.65, y, z * 0.47]);
      bounds.push([0, y, z * postZ]);
    }
    bounds.push(
      [pad.far, 0, pad.offset + z * pad.halfWidth],
      [pad.far, pad.top, pad.offset + z * pad.halfWidth],
    );
  }
  if (!detail && field.ground)
    for (const { x, z } of field.ground.steps) {
      bounds.push([x - 0.7, 0, z], [x + 0.7, 2.4, z]);
    }
  const extent = bounds.map((p) => new Vector3(p[0] - cx, p[1] - 1.23, p[2]));
  const size =
    Math.min(
      357 / Math.max(...extent.map((p) => Math.abs(p.dot(right)))),
      177 / Math.max(...extent.map((p) => Math.abs(p.dot(up)))),
    ) * zoom;
  const project = ([x, y, z]: XYZ) => {
    const v = new Vector3(x - cx, y - 1.23, z);
    return new Vector3(
      380 + size * v.dot(right),
      226 - size * v.dot(up),
      v.dot(forward),
    );
  };
  return { size, project, forward, pad, postZ };
}
type Project = ReturnType<typeof camera>["project"];
function points(p: Project, coords: XYZ[]) {
  return coords
    .map((v) => {
      const q = p(v);
      return q.x + "," + q.y;
    })
    .join(" ");
}

// Evaluate only the visible faces of a solid with per-face colours.
function Box({
  p,
  eye,
  center,
  dimensions,
  colors,
  outline = "#081723",
}: {
  p: Project;
  eye: Vector3;
  center: XYZ;
  dimensions: XYZ;
  colors: string[];
  outline?: string;
}) {
  const [x, y, z] = center;
  const [a, b, c] = dimensions.map((n) => n / 2);
  const X = eye.x > 0 ? a : -a,
    Z = eye.z > 0 ? c : -c;
  return (
    <g stroke={outline} strokeWidth=".65" strokeLinejoin="round">
      <polygon
        fill={colors[1]}
        points={points(p, [
          [x + X, y - b, z - c],
          [x + X, y + b, z - c],
          [x + X, y + b, z + c],
          [x + X, y - b, z + c],
        ])}
      />
      <polygon
        fill={colors[2]}
        points={points(p, [
          [x - a, y - b, z + Z],
          [x + a, y - b, z + Z],
          [x + a, y + b, z + Z],
          [x - a, y + b, z + Z],
        ])}
      />
      <polygon
        fill={colors[0]}
        points={points(p, [
          [x - a, y + b, z - c],
          [x + a, y + b, z - c],
          [x + a, y + b, z + c],
          [x - a, y + b, z + c],
        ])}
      />
    </g>
  );
}
type Cam = ReturnType<typeof camera>;
function Grid({ cam }: { cam: Cam }) {
  const p = cam.project;
  return (
    <g className="field-grid" stroke="#294156" strokeWidth=".85">
      {Array.from({ length: 45 }, (_, j) => j - 22).map((i) => (
        <g
          key={i}
          opacity={
            (i % 2 ? 0.41 : 0.75) *
            Math.max(0.1, 1 - Math.max(0, Math.abs(i) - 4) / 10)
          }
        >
          <polyline
            points={points(p, [
              [i, 0, -24],
              [i, 0, 24],
            ])}
          />
          <polyline
            points={points(p, [
              [-24, 0, i],
              [24, 0, i],
            ])}
          />
        </g>
      ))}
      <polyline
        stroke="#5a859a"
        strokeWidth="1.25"
        strokeDasharray="6 6"
        points={points(p, [
          [-14, 0.002, 0],
          [0, 0.002, 0],
        ])}
      />
      {[-1, 1].map((side) => (
        <polyline
          key={side}
          stroke="#6ca8b8"
          strokeWidth="1.4"
          points={points(p, [
            [-1.6, 0.002, 0.52 * side],
            [-0.55, 0.002, 0.52 * side],
          ])}
        />
      ))}
    </g>
  );
}
function Mat({ cam }: { cam: Cam }) {
  const p = cam.project,
    eye = cam.forward;
  const { pad } = cam;
  const center = (pad.near + pad.far) / 2,
    len = pad.far - pad.near,
    width = pad.halfWidth * 2;
  const panels = Array.from(
    { length: 4 },
    (_, i) => ((i - 1.5) * width) / 4,
  ).sort((a, b) => (a - b) * eye.z);
  return (
    <g className="landing-mat">
      <polygon
        points={points(p, [
          [pad.near, 0, pad.offset - pad.halfWidth],
          [pad.far, 0, pad.offset - pad.halfWidth],
          [pad.far, 0, pad.offset + pad.halfWidth],
          [pad.near, 0, pad.offset + pad.halfWidth],
        ])}
        fill="#000b15"
        opacity=".75"
      />
      <Box
        p={p}
        eye={eye}
        center={[center, pad.top * 0.09, pad.offset]}
        dimensions={[len, pad.top * 0.18, width]}
        colors={["#1e3a54", "#102c44", "#162f47"]}
      />
      {panels.map((z) => (
        <Box
          p={p}
          eye={eye}
          key={z}
          center={[center, pad.top * 0.51, z + pad.offset]}
          dimensions={[len, pad.top * 0.68, width / 4 - 0.012]}
          colors={["#3375a2", "#245788", "#19476c"]}
        />
      ))}
      <Box
        p={p}
        eye={eye}
        center={[center, pad.top * 0.92, pad.offset]}
        dimensions={[len, pad.top * 0.16, width]}
        colors={["#397fb4", "#579ed1", "#468abe"]}
        outline="#73afda"
      />
      {[-1, 1].map((sign) => (
        <polyline
          key={sign}
          stroke="#85c8ed"
          strokeWidth=".95"
          opacity=".75"
          fill="none"
          points={points(p, [
            [center - len * 0.14, pad.top, pad.offset + sign * width * 0.38],
            [center + len * 0.32, pad.top, pad.offset + sign * width * 0.38],
            [center + len * 0.32, pad.top, pad.offset + sign * width * 0.28],
          ])}
        />
      ))}
      {[-1, 0, 1].map((k) => (
        <polyline
          key={k}
          stroke="#79b3dc"
          strokeWidth=".8"
          opacity=".65"
          points={points(p, [
            [pad.near, pad.top, pad.offset + (k * width) / 4],
            [pad.far, pad.top, pad.offset + (k * width) / 4],
          ])}
        />
      ))}
    </g>
  );
}
function Post({ cam, z, height }: { cam: Cam; z: number; height: number }) {
  const { project: p, forward: eye } = cam;
  const steel = ["#cde0eb", "#7696ab", "#a4c4d4"];
  return (
    <g className="standard">
      <Box
        p={p}
        eye={eye}
        center={[-0.13, 0.043, z]}
        dimensions={[0.6, 0.085, 0.24]}
        colors={["#68899f", "#254563", "#395a73"]}
      />
      <Box
        p={p}
        eye={eye}
        center={[0, (height + 0.36) / 2, z]}
        dimensions={[0.072, height + 0.36, 0.072]}
        colors={steel}
      />
      <Box
        p={p}
        eye={eye}
        center={[0, height + 0.35, z]}
        dimensions={[0.085, 0.08, 0.085]}
        colors={["#b3fff0", "#149f95", "#1acabe"]}
      />
      <Box
        p={p}
        eye={eye}
        center={[0, height - 0.04, z]}
        dimensions={[0.115, 0.09, 0.14]}
        colors={["#a4d9df", "#0a5462", "#146879"]}
      />
      {Array.from({ length: Math.floor((height + 0.28) * 10) }, (_, i) => (
        <polyline
          key={i}
          stroke="#24475e"
          strokeWidth=".85"
          points={points(p, [
            [-0.032, (i + 1) / 10, z],
            [i % 5 === 4 ? 0.035 : 0.007, (i + 1) / 10, z],
          ])}
        />
      ))}
    </g>
  );
}
function Bar({ cam, height }: { cam: Cam; height: number }) {
  const p = cam.project,
    w = Math.max(3.1, cam.size * 0.043);
  const line = (a: number, b: number) =>
    points(p, [
      [0, height, a],
      [0, height, b],
    ]);
  const { postZ } = cam;
  const tag = p([0, height + 0.57, cam.forward.z < 0 ? postZ : -postZ]);
  return (
    <g className="crossbar">
      <polyline
        points={line(-postZ, postZ)}
        stroke="#061421"
        strokeWidth={w + 2}
      />
      <polyline points={line(-postZ, postZ)} stroke="#ff604b" strokeWidth={w} />
      {[-1, 1].map((d) => (
        <g key={d}>
          <polyline
            points={line(d * postZ * 0.87, d * postZ)}
            stroke="#fcfffb"
            strokeWidth={w}
          />
          <polyline
            points={line(d * postZ * 0.72, d * postZ * 0.77)}
            stroke="#fff0cd"
            strokeWidth={w}
          />
        </g>
      ))}
      <polyline points={line(-0.13, 0.13)} stroke="#fff6ce" strokeWidth={w} />
      <g transform={`translate(${tag.x} ${tag.y})`}>
        <rect
          x="-36"
          y="-13"
          width="72"
          height="24"
          rx="5"
          fill="#382329"
          stroke="#b0584c"
        />
        <text
          fill="#ffc3aa"
          fontWeight="600"
          fontSize="14"
          textAnchor="middle"
          y="4"
        >
          {+(height * 100).toFixed(1)} cm
        </text>
      </g>
    </g>
  );
}
function Equipment({ cam, bar }: { cam: Cam; bar: number }) {
  const { postZ } = cam;
  const far = cam.forward.z < 0 ? postZ : -postZ;
  const mat = <Mat cam={cam} />;
  return (
    <g className="apparatus">
      {cam.forward.x <= 0 && mat}
      <Post cam={cam} z={far} height={bar} />
      <Bar cam={cam} height={bar} />
      <Post cam={cam} z={-far} height={bar} />
      {cam.forward.x > 0 && mat}
    </g>
  );
}
type Props = {
  ground?: Ground;
  start: number;
  frames: any[];
  index: number;
  show: boolean;
  motion: ReturnType<typeof floorMotion>;
  events: number[];
  fps: number;
  height: number;
  bar: number;
  bones: number[][];
};
export default function FieldView({
  frames,
  index,
  show,
  motion,
  events,
  fps,
  height,
  bar,
  bones,
  ground,
  start,
}: Props) {
  const field = useMemo(
    () => fieldMotion(frames, motion, events, fps, height, bar, ground, start),
    [frames, motion, events, fps, height, bar, ground, start],
  );
  const [view, set] = useState(initial);
  const drag = useRef<{ x: number; y: number; view: Camera } | null>(null);
  const cam = useMemo(() => camera(field, view), [field, view]);
  const scenery = useMemo(
    () => (
      <>
        <Grid cam={cam} />
        {field.ground?.steps.map(({ i, x, z, side }) => {
          const pt = cam.project([x, 0.01, z]);
          return (
            <circle
              key={i + "-" + side}
              cx={pt.x}
              cy={pt.y}
              r={4}
              stroke="#061522"
              fill={side ? "#83abff" : "#33ebcd"}
            >
              <title>
                {"左右"[side]}脚 · 第 {i + 1} 帧 · 距杆 {Math.abs(x).toFixed(2)}{" "}
                m
              </title>
            </circle>
          );
        })}
        <Equipment cam={cam} bar={field.bar} />
      </>
    ),
    [cam, field],
  );
  const path = useMemo(
    () =>
      curve(
        field.trace.map((v) => {
          if (!v) return null;
          const q = cam.project(v);
          return [q.x, q.y];
        }),
        frames.length - 1,
      ),
    [cam, field],
  );
  const root = field.roots[index],
    joints = field.joints[index];
  const pts = joints?.map(cam.project) ?? [],
    f = frames[index];
  const visible = (i: number) => pts[i] && f.q[i] > 0.34;
  const links = bones
    .filter(([a, b]) => visible(a) && visible(b))
    .sort(([a, b], [c, d]) => pts[a].z + pts[b].z - pts[c].z - pts[d].z);
  const ids = Array.from(new Set(bones.flat()))
    .filter(visible)
    .sort((a, b) => pts[a].z - pts[b].z);
  const com = cam.project(root);
  const { pad } = field;
  const footprint = cam.project([
    root[0],
    root[0] > pad.near ? pad.top : 0,
    root[2],
  ]);
  const width = Math.max(3.2, cam.size * 0.048);
  const touch = (j: number) =>
    j >= 29 &&
    joints &&
    joints[j][1] < 0.001 &&
    ["heel", "flat", "toe"].includes(motion.modes[index][(j - 29) % 2]);
  return (
    <div
      className="model"
      data-reference="ground"
      title="拖动旋转场地，滚轮缩放，双击复位"
    >
      <svg
        className="field-view"
        viewBox="0 0 760 440"
        aria-label="固定场地三维跳高复盘"
        onPointerDown={(ev) => {
          ev.currentTarget.setPointerCapture(ev.pointerId);
          drag.current = { x: ev.clientX, y: ev.clientY, view };
        }}
        onPointerMove={(ev) => {
          const d = drag.current;
          if (d)
            set({
              ...d.view,
              yaw: d.view.yaw + field.direction * (ev.clientX - d.x) * 0.009,
              pitch: Math.min(
                Math.PI / 2,
                Math.max(0, d.view.pitch + (ev.clientY - d.y) * 0.008),
              ),
            });
        }}
        onLostPointerCapture={() => (drag.current = null)}
        onDoubleClick={() => set(initial)}
        onWheel={(ev) =>
          set({
            ...view,
            zoom: Math.min(
              2.6,
              Math.max(0.65, view.zoom * Math.exp(-0.001 * ev.deltaY)),
            ),
          })
        }
      >
        {scenery}
        {links.length > 0 && (
          <ellipse
            cx={footprint.x}
            cy={footprint.y}
            rx={cam.size * 0.32}
            ry={Math.max(2, cam.size * 0.21 * Math.sin(view.pitch))}
            fill="#030a10"
            opacity=".54"
          />
        )}
        {show && (
          <path
            className="com-track"
            d={path}
            stroke="#ffbf50"
            strokeWidth="2.35"
            strokeLinejoin="round"
            fill="none"
          />
        )}
        {show && field.trace[index] && (
          <line
            x1={com.x}
            y1={com.y}
            x2={footprint.x}
            y2={footprint.y}
            stroke="#ffcc70"
            strokeWidth="1.1"
            strokeDasharray="3 5"
            opacity=".68"
          />
        )}
        <g className="athlete">
          {visible(7) && visible(8) && (
            <circle
              cx={(pts[7].x + pts[8].x) / 2}
              cy={(pts[7].y + pts[8].y) / 2}
              r={cam.size * 0.097}
              fill="#91b9ca"
              stroke="#d6f6ff"
              strokeWidth="1.3"
            />
          )}
          {links.map(([a, b]) => (
            <line
              key={a + "-" + b}
              x1={pts[a].x}
              y1={pts[a].y}
              x2={pts[b].x}
              y2={pts[b].y}
              stroke="#e4f5ff"
              strokeWidth={width}
              strokeDasharray={
                Math.min(f.q[a], f.q[b]) < 0.5 ? "4 3" : undefined
              }
              strokeLinecap="round"
            />
          ))}
          {ids
            .filter((j) => j > 8 || !visible(7) || !visible(8))
            .map((j) => (
              <circle
                key={j}
                data-joint={j}
                data-contact={touch(j) ? "yes" : undefined}
                cx={pts[j].x}
                cy={pts[j].y}
                r={width * (j >= 29 ? 0.92 : 1.19)}
                fill={
                  touch(j)
                    ? "#ffce68"
                    : f.q[j] < 0.5
                      ? "#8398a9"
                      : j % 2
                        ? "#23ebcc"
                        : "#6baaff"
                }
                stroke="#082133"
                strokeWidth="1.2"
              />
            ))}
          {show && field.trace[index] && (
            <circle
              className="com-position"
              cx={com.x}
              cy={com.y}
              r={width * 1.4}
              fill="#ffba47"
              stroke="#4a361a"
            />
          )}
        </g>
        {!links.length && (
          <text x="380" y="93" textAnchor="middle" fill="#bacad6" fontSize="14">
            {field.ground && frames[index].xy
              ? "此段地面定位不足，请补标或核对触地"
              : "本帧追踪中断"}
          </text>
        )}
      </svg>
      <div className="support-status">
        {motion.modes[index].map((mode, s) => (
          <span className={mode} key={s}>
            {"左右"[s]} · {names[mode]}
          </span>
        ))}
      </div>
      <small className="scene-note">
        {field.ground
          ? "地面标定 · " + field.ground.steps.length + " 个落点 · 腾空估算"
          : "未标地面 · 示意位置"}
      </small>
      <div className="views">
        <button
          className={view.detail ? "active" : ""}
          onClick={() => set({ ...view, zoom: 1, detail: !view.detail })}
        >
          {view.detail ? "全场" : "过杆特写"}
        </button>
        {presets.map(([label, yaw, pitch]) => (
          <button
            key={label}
            className={view.yaw === yaw && view.pitch === pitch ? "active" : ""}
            onClick={() => set({ ...view, yaw, pitch, zoom: 1 })}
          >
            {label}
          </button>
        ))}
        <button title="重置视角" onClick={() => set(initial)}>
          复位
        </button>
      </div>
    </div>
  );
}
