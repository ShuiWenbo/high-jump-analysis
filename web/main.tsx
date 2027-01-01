import React, { useState, useEffect, useRef, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  History,
  UploadCloud,
  ArrowRight,
  Plus,
  ChevronRight,
  ShieldCheck,
  FileVideo,
  ScanLine,
  Cuboid,
  ChartNoAxesCombined,
  Undo2,
} from "lucide-react";
import { GroundPanel, GridPreview } from "./GroundPanel";
import { defaults, usable, type Ground } from "./ground";
import { client, media } from "./client";
import Hero from "./Hero";
import "./style.css";
const Review = lazy(() => import("./Review"));
type Point = [number, number];
function App() {
  const [clip, set] = useState<any>(null),
    [list, history] = useState<any[] | null>(null),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [result, show] = useState<any>(null),
    [height, h] = useState(""),
    [bar, b] = useState(""),
    [leg, l] = useState("自动"),
    [start, s] = useState(0),
    [end, e] = useState(0),
    [idx, move] = useState(0),
    [marks, setMarks] = useState<{ frame: number; x: number; y: number }[]>([]),
    [points, mark] = useState<Point[]>([]),
    [cal, anchor] = useState(0),
    [mode, tool] = useState(false),
    [auto, allowAuto] = useState(false),
    [drag, hover] = useState(false);
  const [ground, setGround] = useState<Ground | null>(null);
  const [picking, locate] = useState(false);
  const here = ground?.marks.find((m) => m.frame === idx);
  const activeMarks = marks.filter((m) => m.frame >= start && m.frame <= end);
  const target = marks.find((m) => m.frame === idx);
  const file = useRef<HTMLInputElement>(null),
    video = useRef<HTMLVideoElement>(null);
  async function api(path = "", opts?: RequestInit): Promise<any> {
    try {
      if (
        import.meta.env.MODE === "online" ||
        path.startsWith("/demo-") ||
        path.startsWith("/web-")
      ) {
        if (
          path.startsWith("/demo-") &&
          path.endsWith("/analyze") &&
          import.meta.env.MODE !== "online"
        ) {
          const form = new FormData();
          form.append(
            "file",
            await (await fetch(media(path.split("/")[1]))).blob(),
            "技术" + path.split("/")[1].slice(5) + ".mp4",
          );
          let source = await api("", { method: "POST", body: form });
          while (source?.status === "preparing") {
            await new Promise((r) => setTimeout(r, 400));
            source = await api("/" + source.id);
          }
          if (source?.status !== "ready") throw Error("演示视频导入失败");
          return api("/" + source.id + "/analyze", opts);
        }
        const data = await client(path, opts);
        fail("");
        return data;
      }
      const res = await fetch("/api/clips" + path, opts);
      const data = await res.json();
      if (!res.ok)
        throw Error(
          typeof data.detail === "string" ? data.detail : "输入有误，请核对",
        );
      fail("");
      return data;
    } catch (err: any) {
      fail(err.message);
      return null;
    }
  }
  function open(c: any) {
    history(null);
    set(c);
    show(null);
    mark([]);
    setGround(null);
    locate(false);
    setMarks([]);
    s(0);
    move(0);
    tool(false);
    locate(false);
    allowAuto(false);
    anchor(0);
    fail("");
    if (c?.config) {
      const p = JSON.parse(c.config);
      h(String(p.height));
      b(String(p.bar));
      l(p.leg);
    }
  }
  useEffect(() => {
    if (!clip) return;
    let cancelled = false;
    const path = "/" + clip.id;
    if (["preparing", "processing"].includes(clip.status)) {
      const timer = setTimeout(async () => {
        const c = await api(path);
        if (c && !cancelled) set(c);
      }, 650);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    if (clip.status === "done")
      api(path + "/result").then((r) => {
        if (!cancelled) show(r);
      });
    else {
      if (clip.status === "edit") {
        const cfg = JSON.parse(clip.config);
        s(cfg.start);
        e(cfg.end);
        move(cfg.start);
        setMarks(
          cfg.marks?.length
            ? cfg.marks
            : cfg.target
              ? [{ frame: cfg.start, x: cfg.target[0], y: cfg.target[1] }]
              : [],
        );
        mark(cfg.points);
        setGround(cfg.ground ?? null);
        anchor(cfg.cal);
      } else e(Math.max(0, Math.round(clip.duration * clip.fps) - 1));
      if (clip.error) fail(clip.error);
    }
    return () => {
      cancelled = true;
    };
  }, [clip]);
  async function upload(f?: File) {
    if (!f) return;
    const data = new FormData();
    data.append("file", f);
    wait(true);
    const c = await api("", { method: "POST", body: data });
    wait(false);
    if (c) open(c);
  }
  const valid = +height > 0 && +height <= 300 && +bar > 0 && +bar <= 300;
  const settings = (
    <>
      <div className="fields">
        {[
          ["运动员身高", height, h],
          ["横杆高度", bar, b],
        ].map(([label, val, update]: any) => (
          <label key={label}>
            {label}
            <div className="number">
              <input
                type="number"
                min="1"
                max="300"
                placeholder={label === "运动员身高" ? "如 180" : "如 175"}
                value={val}
                onChange={(ev) => update(ev.target.value)}
              />
              cm
            </div>
          </label>
        ))}
      </div>
      <label>起跳脚</label>
      <div className="seg">
        {["自动", "左", "右"].map((x) => (
          <button
            key={x}
            onClick={() => l(x)}
            className={leg === x ? "active" : ""}
          >
            {x === "自动" ? "自动识别" : x + "脚"}
          </button>
        ))}
      </div>
    </>
  );
  const jump = (k: number) => {
    move(k);
    if (video.current) video.current.currentTime = (k + 0.1) / clip.fps;
  };
  const analyzing =
    busy ||
    (clip &&
      (["processing", "preparing"].includes(clip.status) ||
        (clip.status === "done" && !result)));
  return (
    <>
      <header>
        <div className="bar row">
          <div className="brand">
            <i>
              <Activity />
            </i>
            跃析 <em>HIGH JUMP ANALYSIS</em>
          </div>
          <nav className="row">
            <button
              className={list ? "" : "selected"}
              onClick={() => open(null)}
            >
              <Plus />
              新建分析
            </button>
            <button
              className={list ? "selected" : ""}
              onClick={async () => history(await api())}
            >
              <History />
              训练记录
            </button>
          </nav>
          <small className="local">
            <u /> 本地运行
          </small>
        </div>
      </header>
      <main>
        {error && <div className="error">{error}</div>}
        {list ? (
          <>
            <h1>训练记录</h1>
            <section className="records">
              {list.length ? (
                list.map((c) => (
                  <button key={c.id} onClick={() => open(c)}>
                    <FileVideo />
                    {c.name}
                    <small>
                      {new Date(
                        c.created.replace(" ", "T") + "Z",
                      ).toLocaleString()}
                      　
                      {
                        (
                          {
                            ready: "待分析",
                            failed: "失败",
                            done: "已完成",
                            processing: "分析中",
                            preparing: "准备中",
                          } as any
                        )[c.status]
                      }
                    </small>
                    <ChevronRight />
                  </button>
                ))
              ) : (
                <p>暂无记录，导入第一段视频后将在这里显示。</p>
              )}
            </section>
          </>
        ) : analyzing ? (
          <section className="loading">
            <Activity />
            <h2>
              {busy
                ? "正在导入"
                : clip.status === "preparing"
                  ? "准备视频预览"
                  : clip.status === "done"
                    ? "加载结果"
                    : "正在分析动作"}
            </h2>
            <progress max={100} value={clip?.progress || undefined} />
            <p>
              {clip?.name}　{clip?.progress || 0}%
            </p>
          </section>
        ) : result ? (
          <Suspense fallback="正在加载三维工作台…">
            <Review
              {...{ clip, result, api }}
              reselect={() => open({ ...clip, status: "edit" })}
            />
          </Suspense>
        ) : !clip || !clip.fps ? (
          <>
            <div className="intro">
              <h1>新建分析</h1>
              <p>导入一段背越式跳高视频，逐帧复盘动作与技术细节。</p>
            </div>
            <div className="start">
              <section className="form">
                <h3>
                  演示复盘 <small>身高 173 cm · 杆高 161 cm</small>
                </h3>
                <div className="demos">
                  {[1, 2].map((j) => (
                    <button
                      key={j}
                      onClick={async () => {
                        const c = await api("/demo-" + j);
                        if (c) open(c);
                      }}
                    >
                      <video
                        muted
                        playsInline
                        preload="auto"
                        src={media("demo-" + j) + "#t=3.5"}
                      />
                      <span>技术 {j} · 查看复盘</span>
                    </button>
                  ))}
                </div>
                <p className="warning">三维分析建模仍有问题，请勿用于参考。</p>
                <h3>
                  <span>01</span> 导入视频
                </h3>
                <button
                  className={"drop " + (drag ? "over" : "")}
                  onDragOver={(ev) => {
                    ev.preventDefault();
                    hover(true);
                  }}
                  onDragLeave={() => hover(false)}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    hover(false);
                    upload(ev.dataTransfer.files[0]);
                  }}
                  onClick={() => file.current?.click()}
                >
                  <i>
                    <UploadCloud />
                  </i>
                  <strong>
                    拖放视频到此处，或 <span>选择文件</span>
                  </strong>
                  <small>支持 MP4、MOV · 单机位视频</small>
                </button>
                <input
                  hidden
                  ref={file}
                  type="file"
                  accept=".mp4,.mov"
                  onChange={(ev) => upload(ev.target.files?.[0])}
                />
                <h3>
                  <span>02</span> 试跳信息
                </h3>
                {settings}
                <button
                  className="primary big"
                  onClick={() => file.current?.click()}
                >
                  选择视频并预览 <ArrowRight />
                </button>
                <small className="privacy">
                  <ShieldCheck /> 视频仅在本机处理与保存
                </small>
              </section>
              <section className="art">
                <div className="row artTitle">
                  <h3>
                    <Cuboid /> 动作捕捉预览
                  </h3>
                  <small>示意图</small>
                </div>
                <Hero />
                <div className="legend">
                  <span>人体骨架</span>
                  <span>质心轨迹</span>
                  <span>横杆</span>
                </div>
                <div className="features">
                  {[
                    [ScanLine, "姿态识别", "33 个人体关键点"],
                    [Cuboid, "三维复盘", "自由旋转视角"],
                    [ChartNoAxesCombined, "技术分析", "关节角度与时序"],
                  ].map(([Icon, x, y]: any) => (
                    <div key={x}>
                      <Icon />
                      <strong>{x}</strong>
                      <small>{y}</small>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        ) : (
          <>
            <h2>{clip.name}</h2>
            <div className="calibrate">
              <section className="timeline">
                <h3>
                  视频预览{" "}
                  <small>
                    {clip.fps.toFixed(2)} fps · {(idx / clip.fps).toFixed(3)} 秒
                  </small>
                </h3>
                <div className="screen">
                  <div
                    className="overlay pick"
                    onClick={(ev) => {
                      const r = ev.currentTarget.getBoundingClientRect();
                      const pt: Point = [
                        (ev.clientX - r.x) / r.width,
                        (ev.clientY - r.y) / r.height,
                      ];
                      if (picking && ground) {
                        const pts = here?.points ?? [];
                        if (pts.length < 5)
                          setGround({
                            ...ground,
                            marks: [
                              ...ground.marks.filter((m) => m !== here),
                              { frame: idx, points: [...pts, pt] },
                            ],
                          });
                      } else if (mode) {
                        if (!points.length) anchor(idx);
                        if (
                          points.length < 4 &&
                          (!points.length || idx === cal)
                        )
                          mark([...points, pt]);
                      } else {
                        allowAuto(false);
                        setMarks((list) =>
                          [
                            ...list.filter((m) => m.frame !== idx),
                            { frame: idx, x: pt[0], y: pt[1] },
                          ].sort((a, b) => a.frame - b.frame),
                        );
                      }
                    }}
                  >
                    <video
                      ref={video}
                      onLoadedMetadata={() => jump(start)}
                      src={media(clip.id)}
                      muted
                      playsInline
                    />
                    {ground && here && picking && (
                      <>
                        <GridPreview g={ground} m={here} />
                        {here.points.map(([x, y], j) => (
                          <i
                            key={j}
                            style={{
                              left: x * 100 + "%",
                              top: y * 100 + "%",
                              background: "#ffce69",
                            }}
                          >
                            {"ABCDE"[j]}
                          </i>
                        ))}
                      </>
                    )}
                    {!picking &&
                      idx === cal &&
                      points.map(([x, y], k) => (
                        <i
                          key={k}
                          style={{ left: x * 100 + "%", top: y * 100 + "%" }}
                        >
                          {"ABCD"[k]}
                        </i>
                      ))}
                    {!picking && target && (
                      <i
                        style={{
                          left: target.x * 100 + "%",
                          top: target.y * 100 + "%",
                        }}
                      >
                        人
                      </i>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  value={idx}
                  min={0}
                  max={Math.round(clip.duration * clip.fps) - 1}
                  onChange={(ev) => jump(+ev.target.value)}
                />
                <div className="row wrap">
                  <button
                    onClick={() => {
                      s(idx);
                    }}
                  >
                    设为起点 · {start + 1}
                  </button>
                  <button onClick={() => e(idx)}>设为终点 · {end + 1}</button>
                  <small>共 {end - start + 1} 帧</small>
                </div>
                <p>
                  {picking
                    ? "正在标记地面，请依次点击 A、B、C、D。第五点 E 可选。"
                    : mode
                      ? "请依次标记两端杆头和对应柱底。"
                      : "在助跑、起跳前和过杆时分别点击同一名运动员上衣中央。重新分析会另存记录。"}
                </p>
                <div className="row wrap">
                  <button disabled={!idx} onClick={() => jump(idx - 1)}>
                    上一帧
                  </button>
                  <small>
                    第 {idx + 1} 帧 · 已选 {activeMarks.length} 处
                  </small>
                  <button
                    disabled={idx >= Math.round(clip.duration * clip.fps) - 1}
                    onClick={() => jump(idx + 1)}
                  >
                    下一帧
                  </button>
                </div>
                <div className="mark-list">
                  {marks.map((m) => (
                    <div className="row" key={m.frame}>
                      <button
                        className={m.frame === idx ? "active" : ""}
                        onClick={() => {
                          tool(false);
                          locate(false);
                          jump(m.frame);
                        }}
                      >
                        {m.frame + 1} 帧{" "}
                        {activeMarks.includes(m) ? "" : "· 区间外"}
                      </button>
                      <button
                        aria-label={"删除第" + (m.frame + 1) + "帧标记"}
                        onClick={() =>
                          setMarks(marks.filter((other) => other !== m))
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </section>
              <section className="form">
                {settings}
                <h3>
                  辅助标定 <small>可跳过</small>
                </h3>
                <div className="seg">
                  <button
                    className={!mode && !picking ? "active" : ""}
                    onClick={() => {
                      tool(false);
                      locate(false);
                    }}
                  >
                    选择运动员 · {activeMarks.length}
                  </button>
                  <button
                    className={mode ? "active" : ""}
                    onClick={() => {
                      tool(true);
                      locate(false);
                      if (points.length) jump(cal);
                    }}
                  >
                    标记横杆 {points.length}/4
                  </button>
                </div>
                <p>
                  在同一帧依次点选 A 横杆左端、B 右端、C 左柱底、D
                  右柱底。仅用于横杆平面投影估算。
                </p>
                <div className="row">
                  <button
                    onClick={() => {
                      mark(points.slice(0, -1));
                      jump(cal);
                    }}
                  >
                    <Undo2 />
                    撤销
                  </button>
                  <button onClick={() => mark([])}>清除标定</button>
                </div>
                <div className="row wrap">
                  <button
                    className={picking ? "active" : ""}
                    onClick={() => {
                      tool(false);
                      locate(true);
                      if (!ground)
                        setGround(
                          JSON.parse(localStorage.getItem("venue") || "null") ??
                            defaults,
                        );
                    }}
                  >
                    地面标定 · {ground?.marks.length ?? 0} 帧
                  </button>
                  {ground && (
                    <button
                      onClick={() => {
                        setGround(null);
                        locate(false);
                      }}
                    >
                      关闭地面标定
                    </button>
                  )}
                </div>
                {ground && picking && (
                  <GroundPanel
                    g={ground}
                    set={setGround}
                    {...{ idx, start, end, jump }}
                  />
                )}
                {!activeMarks.length && (
                  <div className="note">
                    <strong>请点选画面中运动员的上衣中央</strong>
                    <p>远景或有观众时，点选能降低跟错人的概率。</p>
                    <label>
                      <input
                        type="checkbox"
                        checked={auto}
                        onChange={(ev) => allowAuto(ev.target.checked)}
                      />{" "}
                      改用自动选人
                    </label>
                  </div>
                )}
                <button
                  className="primary big"
                  disabled={
                    (!activeMarks.length && !auto) ||
                    (!!ground && !usable(ground, start, end)) ||
                    !valid ||
                    end - start < 6 ||
                    (!!points.length &&
                      (points.length !== 4 || cal < start || cal > end))
                  }
                  onClick={async () => {
                    const c = await api("/" + clip.id + "/analyze", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        height: +height,
                        bar: +bar,
                        leg,
                        start,
                        end,
                        ground,
                        marks: activeMarks,
                        points,
                        cal: points.length ? cal : start,
                      }),
                    });
                    if (c) set(c);
                  }}
                >
                  开始分析 <ArrowRight />
                </button>
                <small>
                  {!valid
                    ? "请填写身高与杆高（1–300 cm）"
                    : end - start < 6
                      ? "至少选择 7 帧"
                      : points.length
                        ? "请确保四点标定帧位于裁剪区间内"
                        : "将跳过横杆平面标定"}
                </small>
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
