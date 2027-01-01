import { media } from "./client";
import { floorMotion, names, type Edits } from "./feet";
import { bounds, clamp } from "./playback";
import { curve, stageMotion, replayOverlay } from "./motion";
import { Maximize2, Minimize2 } from "lucide-react";
import React, { useRef, useState, useEffect } from "react";
import FieldView from "./FieldView";
import { flushSync } from "react-dom";
import * as echarts from "echarts";
import {
  Play,
  Pause,
  StepBack,
  StepForward,
  Printer,
  Download,
  Repeat,
  RotateCcw,
} from "lucide-react";
const bones = [
  [7, 8],
  [7, 11],
  [8, 12],
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 19],
  [12, 14],
  [14, 16],
  [16, 20],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [28, 32],
];

const labels = ["助跑", "倒二步", "着地", "离地", "腾空", "过杆", "落垫"];
const tips = [
  "核对弧线助跑中身体倾斜是否连贯。",
  "对照最后一步，观察髋部下降与脚落地的先后。",
  "检查支撑腿屈膝幅度与躯干姿态。",
  "对照着地帧，查看蹬伸与摆臂是否同步。",
  "观察摆动腿与肩部转向的配合。",
  "检查肩部下降与挺髋时机，再逐帧查看收腿是否过早。",
  "回看小腿越杆与背部接触垫面的顺序。",
];
const joints = ["膝", "髋", "踝", "肩", "肘"];
const fmt = (n: any) => (n == null ? "—" : n + "°");
function Plot({ frames, i, metric, seek, fps, motion }: any) {
  const onSeek = useRef(seek);
  onSeek.current = seek;
  const div = useRef<HTMLDivElement>(null),
    chart = useRef<any>(null);
  useEffect(() => {
    const c = (chart.current = echarts.init(div.current));
    const series =
      metric === "质心"
        ? ["原画面", "补偿后"]
        : metric === "躯干"
          ? ["躯干"]
          : ["左" + metric, "右" + metric];
    c.setOption({
      color: ["#30ddc1", "#72a9ff"],
      animation: false,
      grid: { left: 48, right: 20, top: 32, bottom: 30 },
      legend: { textStyle: { color: "#acc0cb" } },
      tooltip: { trigger: "axis" },
      xAxis: {
        type: "category",
        data: frames.map((_: any, k: number) => (k / fps).toFixed(3)),
        axisLabel: { color: "#879da8" },
      },
      yAxis: {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: "#20313b" } },
        axisLabel: { formatter: metric === "质心" ? "{value}%" : "{value}°" },
      },
      series: series.map((name, j) => ({
        name,
        type: "line",
        showSymbol: false,
        data: frames.map((f: any, k: number) => {
          if (metric !== "质心") return f.a[name];
          const pt = j ? motion.stable[k] : motion.image[k];
          return pt ? +((1 - pt[1]) * 100).toFixed(2) : null;
        }),
      })),
    });
    c.getZr().on("click", (e: any) => {
      const k = c.convertFromPixel({ seriesIndex: 0 }, [
        e.offsetX,
        e.offsetY,
      ])[0];
      if (frames[k]) onSeek.current(k);
    });
    const obs = new ResizeObserver(() => c.resize());
    obs.observe(div.current!);
    return () => {
      obs.disconnect();
      c.dispose();
    };
  }, [frames, metric, motion]);
  useEffect(() => {
    chart.current.setOption({
      series: [
        {
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            lineStyle: { color: "#ffd277" },
            data: [{ xAxis: i }],
          },
        },
      ],
    });
  }, [i, metric]);
  return <div ref={div} style={{ height: 192 }} />;
}
export default function Review({ clip, result, api, reselect }: any) {
  const cfg = React.useMemo(() => JSON.parse(clip.config), [clip.config]),
    frames = result.frames,
    fps = clip.fps,
    last = frames.length - 1;
  const [events, setEvents] = useState<number[]>(result.events),
    [time, setTime] = useState(cfg.start / fps),
    [playing, play] = useState(false),
    [speed, rate] = useState(0.5),
    [loop, repeat] = useState(false),
    [metric, choose] = useState("膝"),
    [flags, toggle] = useState([true, true, true]),
    [range, limit] = useState<[number | null, number | null]>([null, null]),
    [correction, select] = useState(3);
  const video = useRef<HTMLVideoElement>(null);
  const [follow, setFollow] = useState(false);
  const [leg, setLeg] = useState<string>(result.leg),
    [confirmed, confirm] = useState<boolean>(!!result.confirmed);
  const [edits, setEdits] = useState<Edits>(result.contactEdits || {});
  const [foot, setFoot] = useState(leg === "右" ? 1 : 0);
  const [from, setFrom] = useState<number | null>(null);
  const [smooth, setSmooth] = useState(false);
  const [busy, wait] = useState(false);
  const [ready, prepared] = useState(false);
  const playbackFps = smooth ? 90 : fps;
  const {
    first: firstOutput,
    last: lastOutput,
    lo,
    hi,
  } = bounds(cfg.start, frames.length, fps, playbackFps, range);
  const outputFrame = clamp(Math.round(time * playbackFps), lo, hi);
  const position = clamp(
    (outputFrame * fps) / playbackFps - cfg.start,
    0,
    last,
  );
  const i = Math.round(position);
  const resume = useRef(false);
  const [aspect, setAspect] = useState(16 / 9);
  const [expanded, expand] = useState("");
  const motion = React.useMemo(
    () => stageMotion(frames, fps, aspect),
    [frames, fps, aspect],
  );
  const floorData = React.useMemo(
    () => floorMotion(frames, motion, fps, events, leg, confirmed, edits, true),
    [frames, motion, fps, events, leg, confirmed, edits],
  );
  async function changeContact(mode: string) {
    const data = await api("/" + clip.id + "/contact", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        start: Math.min(i, from ?? i),
        end: Math.max(i, from ?? i),
        side: foot,
        mode,
      }),
    });
    if (data) {
      setEdits(data);
      setFrom(null);
    }
  }
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    wait(true);
    api("/" + clip.id + "/smooth", { method: "POST" }).then((data: any) => {
      if (cancelled) return;
      wait(false);
      if (!data || data.fps !== 90) return;
      prepared(true);
      // Avoid switching underneath someone who has begun reviewing the source.
      if (
        video.current?.paused &&
        video.current.currentTime <= (cfg.start + 0.2) / fps
      )
        setSmooth(true);
    });
    return () => {
      cancelled = true;
    };
  }, [clip.id, attempt]);
  function switchReplay() {
    if (!ready) return retry(attempt + 1);
    resume.current = playing && lo < hi;
    video.current?.pause();
    setSmooth(!smooth);
  }
  function enlarge(pane: string) {
    const active = expanded === pane;
    const label = active ? "还原窗口" : "放大" + pane;
    return (
      <button
        title={label}
        aria-label={label}
        onClick={() => expand(active ? "" : pane)}
      >
        {active ? <Minimize2 /> : <Maximize2 />}
      </button>
    );
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") expand("");
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const overlay = React.useMemo(
    () => replayOverlay(frames, motion.image, position, flags[2]),
    [frames, motion, position, flags[2]],
  );
  const f = { ...frames[i], xy: overlay.xy, com: overlay.com },
    stage = events.reduce((s, x, k) => (i >= x ? k : s), 0);
  const focus = follow && f.xy && [11, 12, 23, 24].every((k) => f.q[k] > 0.34);
  const center = (d: number) =>
    Math.max(
      1 / 6,
      Math.min(
        5 / 6,
        [11, 12, 23, 24].reduce((sum, k) => sum + f.xy[k][d], 0) / 4,
      ),
    );
  const usable = confirmed || result.reliable;
  async function save(next: number[], foot: string, ok: boolean) {
    const saved = await api(
      "/" +
        clip.id +
        "/events?leg=" +
        encodeURIComponent(foot) +
        "&confirmed=" +
        ok,
      {
        method: "PUT",
        body: JSON.stringify(next),
        headers: { "Content-Type": "application/json" },
      },
    );
    if (saved) {
      setEvents(saved);
      setLeg(foot);
      confirm(ok);
    }
  }
  function seekOutput(n: number, min = lo, max = hi) {
    const v = video.current;
    if (!v) return;
    v.pause();
    const frame = clamp(n, min, max);
    v.currentTime = (frame + 0.05) / playbackFps;
    setTime(frame / playbackFps);
  }
  function seek(k: number) {
    const n = clamp(
      Math.round(((cfg.start + k) * playbackFps) / fps),
      firstOutput,
      lastOutput,
    );
    if (n < lo || n > hi) limit([null, null]);
    seekOutput(n, firstOutput, lastOutput);
  }
  function boundary(side: number, n: number) {
    const frame =
      side === 0 ? clamp(n, firstOutput, hi) : clamp(n, lo, lastOutput);
    limit(
      side === 0
        ? [frame === firstOutput ? null : frame / playbackFps, range[1]]
        : [range[0], frame === lastOutput ? null : frame / playbackFps],
    );
    seekOutput(frame, firstOutput, lastOutput);
  }
  useEffect(() => {
    const v = video.current!;
    let id: number;
    function tick(_: number, m: VideoFrameCallbackMetadata) {
      const n = Math.round(m.mediaTime * playbackFps);
      if (!v.paused && !v.seeking) {
        if (n >= hi) {
          if (loop && lo < hi) {
            v.currentTime = (lo + 0.05) / playbackFps;
            setTime(lo / playbackFps);
          } else seekOutput(hi);
        } else if (n >= lo) flushSync(() => setTime(n / playbackFps));
      }
      id = v.requestVideoFrameCallback(tick);
    }
    id = v.requestVideoFrameCallback(tick);
    return () => v.cancelVideoFrameCallback(id);
  }, [lo, hi, loop, playbackFps, smooth]);
  useEffect(() => {
    function step(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target as Element)?.closest(
          "input,select,textarea,[contenteditable]",
        )
      )
        return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      seekOutput(outputFrame + (e.key === "ArrowLeft" ? -1 : 1));
    }
    window.addEventListener("keydown", step);
    return () => window.removeEventListener("keydown", step);
  });
  function start() {
    const v = video.current!;
    if (playing) seekOutput(outputFrame);
    else {
      if (outputFrame >= hi) seekOutput(lo);
      v.playbackRate = speed;
      void v.play();
    }
  }
  function csv() {
    const rows = [
      [
        "帧",
        "秒",
        ...Object.keys(f.a),
        "质心X",
        "质心Y",
        "补偿X",
        "补偿Y",
        "髋相对X",
        "髋相对Y",
        "髋相对Z",
        "杆平面估算cm",
        "插值",
        "阶段",
        "左脚估计或校正",
        "右脚估计或校正",
      ],
      ...frames.map((r: any, k: number) => [
        k + cfg.start,
        k / fps,
        ...Object.values(r.a),
        ...(r.com || [null, null]),
        ...(r.stable || [null, null]),
        ...(r.relative || [null, null, null]),
        r.projected,
        r.interpolated,
        labels.filter((_, j) => events[j] === k).join("/"),
        ...floorData.modes[k].map(
          (m, s) => names[m] + (edits[k + "-" + s] ? "（校正）" : ""),
        ),
      ]),
    ];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(["\ufeff" + rows.map((row) => row.join(",")).join("\n")], {
        type: "text/csv",
      }),
    );
    a.download = "jump.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const knee = (k: number) => frames[events[k]].a[leg + "膝"];
  function insight(k: number) {
    if (!usable) return "请先核对七个阶段的候选帧，再确认分段。";
    const curr = frames[events[k]].a,
      prev = frames[events[Math.max(0, k - 1)]].a;
    const swing = leg === "左" ? "右" : "左";
    const name = [
      "躯干",
      "躯干",
      leg + "膝",
      leg + "膝",
      swing + "髋",
      leg + "髋",
      swing + "膝",
    ][k];
    if (
      (k >= 2 && leg === "待确认") ||
      curr[name] == null ||
      prev[name] == null
    )
      return "请检查起跳脚或关节遮挡。";
    const diff = +(curr[name] - prev[name]).toFixed(1);
    if (k === 3 && diff <= 0)
      return "离地帧膝角未大于着地帧，请复核帧位与支撑腿伸展。";
    return (
      name +
      (k < 2 ? "倾角" : "夹角") +
      fmt(curr[name]) +
      (k ? "，较上一阶段变化 " + diff + "°。" : "。")
    );
  }
  return (
    <>
      <div className="row wrap">
        <div>
          <h2>{clip.name}</h2>
          <small>
            {cfg.height} cm 身高　/　{cfg.bar} cm 杆高　/　起跳脚{" "}
            <select
              value={leg}
              onChange={(ev) => save(events, ev.target.value, confirmed)}
            >
              {[...new Set([leg, "左", "右"])].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <span className="printonly">{leg}</span>　/　原片 {fps.toFixed(2)}{" "}
            fps
          </small>
        </div>
        <div className="row">
          <button onClick={reselect}>选人 / 场地标定</button>
          <button onClick={csv}>
            <Download /> CSV
          </button>
          <button onClick={() => window.print()}>
            <Printer /> 打印 / PDF
          </button>
        </div>
      </div>
      {result.failedMarks?.length > 0 && (
        <p className="error">
          第 {result.failedMarks.map((k: number) => k + 1).join("、")}{" "}
          帧未能重新锁定，请改选相邻清晰帧。
        </p>
      )}
      <div className="work" data-expanded={expanded}>
        <section>
          <h3>
            视频复盘{" "}
            <small>
              {f.interpolated
                ? "姿态插值"
                : f.xy
                  ? smooth
                    ? "90 fps 回放"
                    : "原画面"
                  : "未追踪到人体"}
            </small>
            {enlarge("视频")}
          </h3>
          <div className="screen">
            <div
              className="overlay"
              style={{ "--aspect": aspect } as React.CSSProperties}
            >
              <div
                style={{
                  position: "relative",
                  transform: focus
                    ? "scale(3) translate(" +
                      (50 - center(0) * 100) +
                      "%," +
                      (50 - center(1) * 100) +
                      "%)"
                    : undefined,
                }}
              >
                <video
                  muted
                  ref={video}
                  onLoadedMetadata={({ currentTarget: v }) => {
                    setAspect(v.videoWidth / v.videoHeight || 16 / 9);
                    seekOutput(outputFrame);
                    if (resume.current && lo < hi) {
                      v.playbackRate = speed;
                      void v.play();
                    }
                    resume.current = false;
                  }}
                  onEnded={() => {
                    if (loop && lo < hi) {
                      seekOutput(lo);
                      void video.current?.play();
                    } else seekOutput(hi);
                  }}
                  onPlay={() => play(true)}
                  onPause={() => play(false)}
                  src={media(clip.id, smooth)}
                />
                <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
                  {flags[0] &&
                    f.xy &&
                    bones.map(
                      ([a, b]) =>
                        Math.min(f.q[a], f.q[b]) > 0.34 && (
                          <line
                            key={a + "-" + b}
                            x1={f.xy[a][0] * 1000}
                            y1={f.xy[a][1] * 1000}
                            x2={f.xy[b][0] * 1000}
                            y2={f.xy[b][1] * 1000}
                            stroke="#19ffcf"
                            strokeWidth={focus ? 0.72 : 1.6}
                            vectorEffect="non-scaling-stroke"
                          />
                        ),
                    )}
                  {flags[2] && (
                    <>
                      <path
                        className="com-track"
                        d={curve(
                          overlay.trail,
                          overlay.trail.length - 1,
                          1000,
                          1000,
                        )}
                        fill="none"
                        stroke="#ffbf50"
                        strokeWidth={focus ? 0.72 : 2.2}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {f.com && (
                        <circle
                          cx={f.com[0] * 1000}
                          cy={f.com[1] * 1000}
                          r={focus ? 2.6 : 7}
                          fill="#ffbf50"
                        />
                      )}
                    </>
                  )}
                </svg>
              </div>
              {focus && flags[2] && (
                <div className="overview-track">
                  <svg
                    viewBox="0 0 160 90"
                    preserveAspectRatio="none"
                    aria-label="跟拍补偿后的质心轨迹"
                  >
                    <path
                      d={curve(
                        overlay.trail,
                        overlay.trail.length - 1,
                        160,
                        90,
                      )}
                      fill="none"
                      stroke="#ffbf50"
                      strokeWidth="1.6"
                    />
                    {f.com && (
                      <circle
                        cx={f.com[0] * 160}
                        cy={f.com[1] * 90}
                        r="2.7"
                        fill="#fff"
                      />
                    )}
                  </svg>
                </div>
              )}
              {flags[1] && f.xy && metric !== "质心" && (
                <b style={{ right: 7, top: 7, transform: "none" }}>
                  {metric === "躯干"
                    ? "躯干 " + fmt(f.a.躯干)
                    : "左" +
                      metric +
                      " " +
                      fmt(f.a["左" + metric]) +
                      "　右" +
                      metric +
                      " " +
                      fmt(f.a["右" + metric])}
                </b>
              )}
            </div>
          </div>
          <div className="row controls">
            <button
              className={follow ? "active" : ""}
              onClick={() => setFollow(!follow)}
            >
              跟随 3×
            </button>
            {["骨架", "夹角", "质心"].map((x, j) => (
              <button
                className={flags[j] ? "active" : ""}
                key={x}
                onClick={() => toggle(flags.map((b, k) => (j === k ? !b : b)))}
              >
                {x}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h3>
            三维姿态 <small>实验模型存在误差，请勿用于参考</small>
            {enlarge("三维姿态")}
          </h3>
          <FieldView
            ground={cfg.ground ?? undefined}
            start={cfg.start}
            frames={frames}
            show={flags[2]}
            motion={floorData}
            index={i}
            events={events}
            fps={fps}
            height={cfg.height}
            bar={cfg.bar}
            bones={bones}
          />
        </section>
      </div>
      <section className="timeline">
        <div className="row wrap replay">
          <button
            className={smooth ? "active" : ""}
            disabled={busy}
            onClick={switchReplay}
          >
            {busy
              ? "正在生成 90 fps…"
              : smooth
                ? "切回原片"
                : ready
                  ? "切换至 90 fps"
                  : "重试生成 90 fps"}
          </button>
          <small>
            {smooth
              ? "90 fps 回放 · 角度取最近原帧"
              : "原片 · " + fps.toFixed(2) + " fps"}
            　·　质心轨迹随镜头更新
          </small>
          {ready && (
            <a href={media(clip.id, true)} download="jump-90fps.mp4">
              下载 90 fps 视频
            </a>
          )}
        </div>
        <div className="row wrap">
          <div className="row wrap">
            <button
              onClick={() => seekOutput(outputFrame - 1)}
              disabled={outputFrame <= lo}
              title="上一帧"
            >
              <StepBack />
            </button>
            <button
              className="primary"
              onClick={start}
              disabled={lo === hi}
              title={playing ? "暂停" : "播放"}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <button
              onClick={() => seekOutput(outputFrame + 1)}
              disabled={outputFrame >= hi}
              title="下一帧"
            >
              <StepForward />
            </button>
            <select
              aria-label="播放速度"
              value={speed}
              onChange={(e) => {
                rate(+e.target.value);
                video.current!.playbackRate = +e.target.value;
              }}
            >
              {[0.1, 0.25, 0.5, 1, 1.5, 2].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
            <small className="timecode">
              第 {outputFrame - firstOutput + 1} /{" "}
              {lastOutput - firstOutput + 1} 帧 ·{" "}
              {((outputFrame - firstOutput) / playbackFps).toFixed(3)} s ·
              原片第 {cfg.start + i + 1} 帧
            </small>
          </div>
          <div className="row wrap">
            <button onClick={() => boundary(0, outputFrame)}>设为起点</button>
            <button onClick={() => boundary(1, outputFrame)}>设为终点</button>
            <button
              className={loop ? "active" : ""}
              aria-pressed={loop}
              title="循环选区"
              onClick={() => repeat(!loop)}
            >
              <Repeat />
            </button>
            <button onClick={() => limit([null, null])} title="重置选区">
              <RotateCcw /> 全段
            </button>
          </div>
        </div>
        <div className="selection">
          <div className="row wrap">
            <strong>
              第 {lo - firstOutput + 1} – {hi - firstOutput + 1} 帧　·　共{" "}
              {hi - lo + 1} 帧
            </strong>
            <small>拖动两端选取片段　·　← → 逐帧</small>
          </div>
          <div className="trim">
            <div className="trim-bar">
              <div
                style={{
                  left:
                    (100 * (lo - firstOutput)) /
                      Math.max(1, lastOutput - firstOutput) +
                    "%",
                  right:
                    (100 * (lastOutput - hi)) /
                      Math.max(1, lastOutput - firstOutput) +
                    "%",
                }}
              />
            </div>
            {[lo, hi].map((n, j) => (
              <input
                key={j}
                type="range"
                aria-label={j ? "选区终点" : "选区起点"}
                min={1}
                max={lastOutput - firstOutput + 1}
                value={n - firstOutput + 1}
                onPointerUp={(e) => e.currentTarget.blur()}
                onChange={(e) => boundary(j, firstOutput + +e.target.value - 1)}
              />
            ))}
          </div>
          <input
            aria-label="选区播放进度"
            type="range"
            min={lo - firstOutput + 1}
            max={hi - firstOutput + 1}
            value={outputFrame - firstOutput + 1}
            onChange={(e) => seekOutput(firstOutput + +e.target.value - 1)}
          />
        </div>
        <div className="row wrap">
          {labels.map((l, k) => (
            <button
              key={l}
              className={stage === k ? "active" : ""}
              onClick={() => seek(events[k])}
            >
              {l} · {(events[k] / fps).toFixed(2)}s
            </button>
          ))}
        </div>
        <div className="row wrap mt-4">
          <small>
            {confirmed
              ? "分段已确认"
              : result.reliable
                ? "自动分段，请核对"
                : "分段可信度低，请逐帧校正"}{" "}
            {usable
              ? " · 支撑期估算 " +
                Math.round((1000 * (events[3] - events[2])) / fps) +
                " ms"
              : ""}
          </small>
          <div className="row">
            <select
              value={correction}
              onChange={(e) => select(+e.target.value)}
            >
              {labels.map((l, k) => (
                <option key={l} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <button
              disabled={smooth}
              onClick={async () => {
                if (smooth) return;
                const next = events.map((e, k) => (k === correction ? i : e));
                await save(next, leg, false);
              }}
            >
              {smooth ? "请切回原片校正" : "设为当前帧"}
            </button>
            <button
              className="active"
              onClick={() => save(events, leg, !confirmed)}
            >
              {confirmed ? "取消确认" : "确认分段"}
            </button>
          </div>
        </div>
      </section>
      <section className="timeline feet">
        <div className="row wrap">
          <h3>脚掌触地</h3>
          <small>
            依据脚跟、前掌和相邻帧估计，黄色为支撑点。校正只影响姿态显示和触地标签。
          </small>
        </div>
        {[0, 1].map((s) => (
          <div key={s} className="foot-row">
            <button
              className={foot === s ? "active" : ""}
              onClick={() => {
                setFoot(s);
                setFrom(null);
              }}
            >
              {"左右"[s]}脚 · {names[floorData.modes[i][s]]}
              {edits[i + "-" + s] ? " ✓" : ""}
            </button>
            <div
              className="foot-strip"
              onClick={(ev) => {
                const b = ev.currentTarget.getBoundingClientRect();
                seek(
                  Math.floor(((ev.clientX - b.left) / b.width) * frames.length),
                );
              }}
            >
              {floorData.modes.map((m, k) => (
                <span
                  key={k}
                  className={m[s]}
                  title={k + 1 + " 帧 · " + names[m[s]]}
                />
              ))}
              <i style={{ left: ((i + 0.5) / frames.length) * 100 + "%" }} />
            </div>
          </div>
        ))}
        {smooth ? (
          <small>请切回原片，逐帧校正脚掌触地。</small>
        ) : (
          <div className="row wrap">
            <button
              className={from === null ? "" : "active"}
              onClick={() => setFrom(from === null ? i : null)}
            >
              {from === null
                ? "设为区间起点"
                : "取消区间 · " + (from + 1) + " 至 " + (i + 1) + " 帧"}
            </button>
            <small>
              校正{"左右"[foot]}脚{from === null ? "当前帧" : "所选区间"}
            </small>
            {(["heel", "flat", "toe", "off", "auto"] as const).map((m) => (
              <button key={m} onClick={() => changeContact(m)}>
                {m === "auto" ? "恢复自动" : names[m]}
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="metrics">
        <h3>
          关节夹角 <small>左 / 右</small>
        </h3>
        {joints.map((x) => (
          <button
            className={"measure " + (metric === x ? "active" : "")}
            key={x}
            onClick={() => choose(x)}
          >
            {x}关节{" "}
            <span>
              {fmt(f.a["左" + x])}　{fmt(f.a["右" + x])}
            </span>
          </button>
        ))}
        <button className="measure" onClick={() => choose("躯干")}>
          躯干倾角 <span>{fmt(f.a.躯干)}</span>
        </button>
        <div className="note">
          <strong>{labels[stage]} · 观察提示</strong>
          <p>
            {insight(stage)} {tips[stage]}
          </p>
        </div>
      </section>
      <section className="timeline">
        <div className="row wrap">
          <h3>
            {metric === "质心" ? "质心纵向位置 · 画高百分比" : "角度变化 · °"}{" "}
            <small>时间 / 秒</small>
          </h3>
          <div className="row wrap">
            {[...joints, "躯干", "质心"].map((x) => (
              <button
                key={x}
                className={metric === x ? "active" : ""}
                onClick={() => choose(x)}
              >
                {x}
              </button>
            ))}
          </div>
        </div>
        <Plot {...{ frames, i, metric, seek, fps, motion }} />
      </section>
      {metric === "质心" && (
        <section className="timeline">
          <h3>
            二维质心轨迹 <small>参考帧坐标 · 虚线为横杆位置</small>
          </h3>
          <div className="paths">
            {["com", "stable"].map((key, j) => (
              <div key={key}>
                <small>{j ? "背景补偿后" : "原画面"}</small>
                <svg
                  viewBox="0 0 500 280"
                  style={{ background: "#09121a", width: "100%" }}
                >
                  {j === 1 && cfg.points.length === 4 && (
                    <line
                      x1={500 * cfg.points[0][0]}
                      y1={280 * cfg.points[0][1]}
                      x2={500 * cfg.points[1][0]}
                      y2={280 * cfg.points[1][1]}
                      stroke="white"
                      strokeDasharray="6 5"
                    />
                  )}
                  <path
                    d={curve(j ? motion.stable : motion.image, last, 500, 280)}
                    fill="none"
                    stroke={j ? "#72a9ff" : "#30ddc1"}
                    strokeWidth="2"
                  />
                  {f[key] && (
                    <circle
                      cx={500 * f[key][0]}
                      cy={280 * f[key][1]}
                      r="5"
                      fill="#ffc764"
                    />
                  )}
                </svg>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="timeline">
        <h3>背越式复盘报告</h3>
        <p>
          {cfg.points.length ? "已标记横杆平面" : "未标定"} · 背景补偿覆盖{" "}
          {result.coverage}% · 当前杆平面投影高度{" "}
          {f.projected == null ? "—" : f.projected + " cm"}
          （仅接近横杆平面时可参考）
        </p>
        {usable ? (
          <p>
            支撑腿膝角从着地 {fmt(knee(2))} 到离地 {fmt(knee(3))}。
            {knee(2) != null && knee(3) != null
              ? "变化 " +
                (knee(3) - knee(2)).toFixed(1) +
                "°，请对照摆臂和蹬伸时机。"
              : "请复核起跳脚及遮挡。"}
          </p>
        ) : (
          <p>以下为候选帧，分段尚未确认。</p>
        )}
        {labels.map((x, k) => (
          <div className="report" key={x} onClick={() => seek(events[k])}>
            {x} · {(events[k] / fps).toFixed(3)}s　左右膝{" "}
            {fmt(frames[events[k]].a.左膝)} / {fmt(frames[events[k]].a.右膝)}　
            {insight(k)} {tips[k]}
          </div>
        ))}
        <small>
          三维建模仍有问题，请勿作为技术参考。未标定时仅示意直线助跑，标定后以落点估算路径，无法可靠测量过杆净空。质心曲线短暂缺失处采用插值，长时间缺失处断开。躯干角以相机竖直方向为参考。缺失项表示置信度不足。质心轨迹不代表真实空间位移。
        </small>
      </section>
    </>
  );
}
