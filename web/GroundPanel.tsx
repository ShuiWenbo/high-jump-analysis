import {
  corners,
  errorAt,
  homography,
  project,
  usable,
  type Ground,
  type Mark,
} from "./ground";
import type { Point } from "./motion";
export function GridPreview({ g, m }: { g: Ground; m: Mark }) {
  const h = homography(corners(g), m.points);
  if (!h) return null;
  const pts = (p: Point[]) =>
    p
      .map((pt) =>
        project(h, pt)
          .map((v) => v * 1000)
          .join(","),
      )
      .join(" ");
  const [a, b, c, d] = corners(g);
  const lerp = (p: Point, q: Point, t: number): Point => [
    p[0] * (1 - t) + q[0] * t,
    p[1] * (1 - t) + q[1] * t,
  ];
  return (
    <svg
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      style={{ pointerEvents: "none" }}
    >
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i} stroke="#ffd06f" strokeWidth="2.5" fill="none">
          <polyline points={pts([lerp(a, b, i / 5), lerp(c, d, i / 5)])} />
          <polyline points={pts([lerp(a, c, i / 5), lerp(b, d, i / 5)])} />
        </g>
      ))}
    </svg>
  );
}
type Props = {
  g: Ground;
  set: (v: Ground) => void;
  idx: number;
  start: number;
  end: number;
  jump: (i: number) => void;
};
export function GroundPanel({ g, set, idx, start, end, jump }: Props) {
  const current = g.marks.find((m) => m.frame === idx);
  const del = () => g.marks.filter((m) => m.frame !== idx);
  const dimensions = [
    ["span", "两柱间距"],
    ["length", "标定纵深"],
    ["width", "垫宽"],
    ["depth", "垫深"],
    ["top", "垫高"],
    ["gap", "杆到垫前沿"],
    ["offset", "垫中心右移"],
  ] as const;
  const input = (v: number, change: (n: number) => void, label: string) => (
    <input
      aria-label={label}
      type="number"
      step=".01"
      value={Number.isFinite(v) ? v : ""}
      onChange={(e) => change(e.target.valueAsNumber)}
    />
  );
  return (
    <div className="ground">
      <p>
        单位为米。面向垫子，依次点 A、B 两柱正下方，再点 C、D 两点。C、D 分别从
        A、B 朝助跑区垂直量出相同纵深。可换帧补标。
      </p>
      <div className="measure">
        {dimensions.map(([k, label]) => (
          <label key={k}>
            {label}
            {input(g[k], (n) => set({ ...g, [k]: n }), label)}
          </label>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          checked={g.fixed}
          onChange={(e) => set({ ...g, fixed: e.target.checked })}
        />{" "}
        全程固定机位（无跟拍、变焦）
      </label>
      <details>
        <summary>自定义地面坐标与检查点 E</summary>
        <p>
          原点为杆中点正下方，向右为 X 正向，朝助跑区为 Y 正向。第五次点击可选
          E，误差超过 25 cm 请重标。
        </p>
        {[...corners(g), g.check].map((p, j) => (
          <div key={j} className="row">
            {"ABCDE"[j]}{" "}
            {p.map((v, k) => (
              <label key={k}>
                {"XY"[k]}{" "}
                {input(
                  v,
                  (n) => {
                    const a = [...p] as Point;
                    a[k] = n;
                    set(
                      j === 4
                        ? { ...g, check: a }
                        : {
                            ...g,
                            corners: corners(g).map((b, i) =>
                              j === i ? a : b,
                            ),
                          },
                    );
                  },
                  "ABCDE"[j] + "XY"[k],
                )}
              </label>
            ))}
          </div>
        ))}
        <button onClick={() => set({ ...g, corners: undefined })}>
          恢复矩形
        </button>
      </details>
      <div className="row wrap">
        {g.marks.map((m) => (
          <button key={m.frame} onClick={() => jump(m.frame)}>
            帧 {m.frame + 1} ·{" "}
            {m.points.length < 4
              ? m.points.length + "/4"
              : !Number.isFinite(errorAt(g, m))
                ? "点位无效"
                : m.points.length === 5
                  ? "误差 " + (100 * errorAt(g, m)).toFixed(1) + " cm"
                  : "四点完成"}
          </button>
        ))}
      </div>
      <div className="row">
        <button
          disabled={!current}
          onClick={() =>
            current &&
            set({
              ...g,
              marks:
                current.points.length > 1
                  ? [
                      ...del(),
                      { ...current, points: current.points.slice(0, -1) },
                    ]
                  : del(),
            })
          }
        >
          撤销一点
        </button>
        <button disabled={!current} onClick={() => set({ ...g, marks: del() })}>
          清除此帧
        </button>
        <button
          onClick={() => {
            localStorage.setItem("venue", JSON.stringify({ ...g, marks: [] }));
            set({ ...g });
          }}
        >
          保存场地尺寸
        </button>
      </div>
      {!usable(g, start, end) && (
        <p>
          请在裁剪范围内完成四点标定并检查尺寸、点序和误差。跳过时请关闭地面标定。
        </p>
      )}
    </div>
  );
}
