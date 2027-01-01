from pathlib import Path
import json, subprocess, sqlite3, uuid, shutil
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from fastapi import FastAPI, UploadFile, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field
from typing import Literal

app = FastAPI()
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"]
)
pool = ThreadPoolExecutor(1)
replay_pool = ThreadPoolExecutor(1)
root = Path("data")
root.mkdir(exist_ok=True)


def query(sql, *args):
    with sqlite3.connect(root / "library.db") as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute(sql, args)]


query(
    "CREATE TABLE IF NOT EXISTS clips(id TEXT PRIMARY KEY,name TEXT,status TEXT,progress INT,config TEXT, fps REAL, duration REAL,error TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP)"
)


def get(key):
    rows = query("SELECT * FROM clips WHERE id=?", key)
    if not rows:
        raise HTTPException(404, "记录不存在")
    return rows[0]


def update(key, status, progress=0, error=""):
    query(
        "UPDATE clips SET status=?,progress=?,error=? WHERE id=?",
        status,
        progress,
        error,
        key,
    )


query(
    "UPDATE clips SET status='failed',error='处理已中断' WHERE status IN ('processing','preparing')"
)


def prepare(key):
    folder = root / key
    src = folder / "source"
    try:

        def probe(path):
            return json.loads(
                subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-select_streams",
                        "v:0",
                        "-show_streams",
                        "-of",
                        "json",
                        str(path),
                    ]
                )
            )["streams"][0]

        info = probe(src)
        rate = Fraction(
            info["avg_frame_rate"]
            if info["avg_frame_rate"] != "0/0"
            else info["r_frame_rate"]
        )
        if rate <= 0:
            raise ValueError()
        out = folder / "clip.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-i",
                str(src),
                "-map",
                "0:v:0",
                "-an",
                "-vf",
                f"scale=trunc(iw/2)*2:trunc(ih/2)*2,fps={rate}",
                "-pix_fmt",
                "yuv420p",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "18",
                "-movflags",
                "+faststart",
                str(out),
            ],
            check=True,
        )
        meta = probe(out)
        query(
            "UPDATE clips SET status='ready',fps=?,duration=? WHERE id=?",
            float(rate),
            float(meta["duration"]),
            key,
        )
    except Exception:
        update(key, "failed", error="视频解码失败，请检查文件和本机 FFmpeg。")
    finally:
        src.unlink(missing_ok=True)


@app.post("/api/clips")
def upload(file: UploadFile):
    key = uuid.uuid4().hex
    folder = root / key
    folder.mkdir()
    with (folder / "source").open("wb") as f:
        shutil.copyfileobj(file.file, f)
    query(
        "INSERT INTO clips(id,name,status,progress) VALUES(?,?,'preparing',0)",
        key,
        file.filename,
    )
    pool.submit(prepare, key)
    return get(key)


@app.get("/api/clips")
def history():
    return query("SELECT * FROM clips ORDER BY rowid DESC")


@app.get("/api/clips/{key}")
def status(key: str):
    return get(key)


@app.get("/api/clips/{key}/video")
def video(key: str):
    get(key)
    return FileResponse(root / key / "clip.mp4")


@app.post("/api/clips/{key}/smooth")
def smooth_video(key: str):
    from replay import RATE, render

    row = get(key)
    if row["status"] != "done":
        raise HTTPException(409, "请先完成分析")
    try:
        render(root / key, row["fps"], row["duration"])
    except (ValueError, OSError, subprocess.CalledProcessError):
        raise HTTPException(500, "补帧失败，请检查 FFmpeg 和可用磁盘空间")
    return {"fps": RATE}


@app.get("/api/clips/{key}/smooth")
def play_smooth(key: str):
    from replay import RATE, OUTPUT

    row = get(key)
    path = root / key / ("clip.mp4" if row["fps"] == RATE else OUTPUT)
    if not path.exists():
        raise HTTPException(404, "尚未生成补帧视频")
    return FileResponse(path)


class AthleteMark(BaseModel):
    frame: int = Field(ge=0)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class GroundMark(BaseModel):
    frame: int = Field(ge=0)
    points: list[tuple[float, float]] = Field(min_length=4, max_length=5)


class Ground(BaseModel):
    marks: list[GroundMark] = Field(min_length=1)
    span: float = Field(ge=1)
    length: float = Field(ge=0.5)
    width: float = Field(ge=1)
    depth: float = Field(ge=1)
    top: float = Field(ge=0.25)
    gap: float = Field(ge=0)
    offset: float
    fixed: bool
    check: tuple[float, float]
    corners: list[tuple[float, float]] | None = None


class Config(BaseModel):
    ground: Ground | None = None
    marks: list[AthleteMark] = Field(default_factory=list)
    height: float = Field(gt=0, le=300)
    bar: float = Field(gt=0, le=300)
    leg: Literal["左", "右", "自动"]
    start: int = Field(ge=0)
    end: int
    points: list[tuple[float, float]]
    target: tuple[float, float] | None = None
    cal: int = 0


def run(key, cfg):
    try:
        from analysis import analyze

        folder = root / key
        result = analyze(
            folder / "clip.mp4", cfg, lambda p: update(key, "processing", p)
        )
        (folder / "result.json").write_text(json.dumps(result, allow_nan=False))
        update(key, "done", 100)
        # Keep analysis available during encoding, even if FFmpeg fails.
        replay_pool.submit(smooth_video, key)
    except Exception as e:
        import traceback

        traceback.print_exc()
        update(key, "failed", error=str(e)[:250] or "分析失败")


@app.post("/api/clips/{key}/analyze")
def start(key: str, cfg: Config):
    row = get(key)
    if row["status"] not in ["ready", "failed", "done"] or not row["fps"]:
        raise HTTPException(409, "当前视频不可分析")
    if (
        not cfg.start <= cfg.cal <= cfg.end
        or cfg.end - cfg.start < 6
        or cfg.end >= round(row["duration"] * row["fps"])
        or len(cfg.points) not in (0, 4)
    ):
        raise HTTPException(422, "请检查裁剪区间与标定点，至少保留 7 帧")
    if len({m.frame for m in cfg.marks}) != len(cfg.marks) or any(
        not cfg.start <= m.frame <= cfg.end for m in cfg.marks
    ):
        raise HTTPException(422, "人物标记应位于分析区间内，每帧一个")
    if row["status"] == "done":
        # Keep earlier results and manual corrections intact.
        source = root / key / "clip.mp4"
        key = uuid.uuid4().hex
        (root / key).mkdir()
        (root / key / "clip.mp4").hardlink_to(source)
        query(
            "INSERT INTO clips(id,name,status,progress,fps,duration) VALUES(?,?,'ready',0,?,?)",
            key,
            row["name"],
            row["fps"],
            row["duration"],
        )
    query(
        "UPDATE clips SET config=?,status='processing',progress=0,error='' WHERE id=?",
        cfg.model_dump_json(),
        key,
    )
    pool.submit(run, key, cfg)
    return get(key)


@app.get("/api/clips/{key}/result")
def result(key: str):
    row = get(key)
    if row["status"] != "done":
        raise HTTPException(409)
    folder = root / key
    obj = json.loads((folder / "result.json").read_text())
    frames = obj["frames"]
    if row.get("config") and frames and "fromPrev" not in frames[0]:
        from analysis import legacy_camera

        start = json.loads(row["config"])["start"]
        for frame, step in zip(frames, legacy_camera(folder, start, frames)):
            frame["fromPrev"] = step
    return obj


@app.put("/api/clips/{key}/events")
def events(
    key: str,
    frames: list[int],
    leg: Literal["左", "右", "待确认"] | None = None,
    confirmed: bool = False,
):
    obj = result(key)
    if (
        len(frames) != 7
        or sorted(set(frames)) != frames
        or min(frames) < 0
        or max(frames) >= len(obj["frames"])
    ):
        raise HTTPException(422, "阶段必须按顺序排列")
    obj["events"] = frames
    obj["confirmed"] = confirmed
    if leg:
        obj["leg"] = leg
    (root / key / "result.json").write_text(json.dumps(obj))
    return obj["events"]


class FootEdit(BaseModel):
    start: int = Field(ge=0)
    end: int = Field(ge=0)
    side: Literal[0, 1]
    mode: Literal["heel", "toe", "flat", "off", "auto"]


@app.put("/api/clips/{key}/contact")
def edit_contact(key: str, edit: FootEdit):
    obj = result(key)
    if not edit.start <= edit.end < len(obj["frames"]):
        raise HTTPException(422, "触地区间超出视频")
    changes = obj.setdefault("contactEdits", {})
    for i in range(edit.start, edit.end + 1):
        name = f"{i}-{edit.side}"
        if edit.mode == "auto":
            changes.pop(name, None)
        else:
            changes[name] = edit.mode
    (root / key / "result.json").write_text(json.dumps(obj))
    return changes


app.mount("/", StaticFiles(directory="dist", html=True, check_dir=False))
