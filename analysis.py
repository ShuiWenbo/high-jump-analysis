import cv2
import numpy as np
import yaml
from pathlib import Path
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

# FreeMoCap / SkellyForge tracker definitions, fetched by setup.sh
body = yaml.safe_load(Path("models/body.yaml").read_text())["aspects"]["body"]


def weights():
    points = dict(zip(body["tracked_points"]["names"], np.eye(33)))
    for name, v in body["virtual_marker_definitions"].items():
        points[name] = sum(
            points[m] * w for m, w in zip(v["marker_names"], v["marker_weights"])
        )
    total = np.zeros(33)
    for name, v in body["center_of_mass_definitions"].items():
        link = body["segment_connections"][name]
        t = v["segment_com_length"]
        total += v["segment_com_percentage"] * (
            (1 - t) * points[link["proximal"]] + t * points[link["distal"]]
        )
    return total / total.sum()


MASS = weights()
JOINTS = [(23, 25, 27), (11, 23, 25), (25, 27, 31), (13, 11, 23), (11, 13, 15)]


def angle(a, b, c):
    u, v = a - b, c - b
    d = np.linalg.norm(u) * np.linalg.norm(v)
    if d < 1e-7:
        return None
    return round(float(np.degrees(np.arccos(np.clip(u @ v / d, -1, 1)))), 1)


def metrics(p, q):
    angles = {}
    for i, name in enumerate(("膝", "髋", "踝", "肩", "肘")):
        for side, label in enumerate("左右"):
            ids = [j + side for j in JOINTS[i]]
            angles[label + name] = angle(*p[ids]) if min(q[ids]) >= 0.5 else None
    hips = p[23:25].mean(0)
    angles["躯干"] = (
        angle(p[11:13].mean(0), hips, hips + [0, -1, 0])
        if min(q[[11, 12, 23, 24]]) >= 0.5
        else None
    )
    return angles


def plane(points):
    a = np.float32(points)
    if (
        a.shape != (4, 2)
        or not cv2.isContourConvex(a[[0, 1, 3, 2]])
        or abs(cv2.contourArea(a[[0, 1, 3, 2]])) < 0.002
    ):
        raise ValueError("请依次重新标记横杆左右端及对应的左右柱底")
    return cv2.getPerspectiveTransform(a, np.float32([[0, 1], [1, 1], [0, 0], [1, 0]]))


def transform(H, p):
    a = H @ np.r_[p, 1.0]
    return a[:2] / a[2] if abs(a[2]) > 1e-6 else None


def motion(old, new, box, floor=False):
    mask = np.full_like(old, 255)
    if floor:
        mask[
            : int(
                len(old)
                * (0.58 if box is None else np.clip(box[:, 1].max() - 0.08, 0.4, 0.85))
            )
        ] = 0
    if box is not None:
        lo, hi = box.min(0) - 0.04, box.max(0) + 0.04
        cv2.rectangle(
            mask,
            tuple((lo * old.shape[::-1]).astype(int)),
            tuple((hi * old.shape[::-1]).astype(int)),
            0,
            -1,
        )
    x = cv2.goodFeaturesToTrack(old, 250, 0.015, 10, mask=mask)
    if x is None or len(x) < 14:
        return None
    y, ok, _ = cv2.calcOpticalFlowPyrLK(old, new, x, None)
    x, y = x[ok.ravel() == 1], y[ok.ravel() == 1]
    if len(x) < 14:
        return None
    mat, inliers = cv2.estimateAffinePartial2D(
        x, y, method=cv2.RANSAC, ransacReprojThreshold=2
    )
    if (
        mat is None
        or inliers.sum() < 12
        or inliers.mean() < 0.6
        or not 0.94 < np.linalg.det(mat[:, :2]) < 1.06
    ):
        return None
    scale = np.diag([*old.shape[::-1], 1])
    return np.linalg.inv(scale) @ np.vstack([mat, [0, 0, 1]]) @ scale


def camera_step(matrix):
    return None if matrix is None else matrix[:2].round(9).tolist()


def background_frame(img):
    h, w = img.shape[:2]
    return cv2.cvtColor(cv2.resize(img, (640, round(640 * h / w))), cv2.COLOR_BGR2GRAY)


def legacy_camera(folder, start, frames):
    """Recover camera motion for older results without re-running pose estimation."""
    import json
    from uuid import uuid4

    cache = folder / f"camera-v1-{start}-{len(frames)}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    cap = cv2.VideoCapture(str(folder / "clip.mp4"))
    steps = []
    old = box = None
    try:
        cap.set(cv2.CAP_PROP_POS_FRAMES, start)
        for f in frames:
            ok, img = cap.read()
            if not ok:
                return steps
            gray = background_frame(img)
            steps.append(None if old is None else camera_step(motion(old, gray, box)))
            old = gray
            if f.get("xy"):
                box = np.asarray(f["xy"])
    finally:
        cap.release()
    temp = cache.with_suffix(f".{uuid4().hex}.tmp")
    try:
        temp.write_text(json.dumps(steps, allow_nan=False))
        temp.replace(cache)
    except OSError:
        temp.unlink(missing_ok=True)
    return steps


def detect(path, cfg, progress):
    import mediapipe as mp

    v = mp.tasks.vision
    opts = v.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path="models/pose.task"),
        running_mode=v.RunningMode.IMAGE,
        min_pose_detection_confidence=0.32,
        min_pose_presence_confidence=0.32,
        num_poses=4,
    )
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS)
    cap.set(cv2.CAP_PROP_POS_FRAMES, cfg.start)
    from tracking import Tracker, recover_between

    from anchors import marks_for, backtrack, resize, lock
    from copy import deepcopy

    marks = marks_for(cfg)
    tracker = None if marks else Tracker(cfg.target)
    seeds = {}
    hues = []
    poses = []
    moves = []
    floors = []
    old = box = None
    with v.PoseLandmarker.create_from_options(opts) as detector:
        for i in range(cfg.end - cfg.start + 1):
            ok, img = cap.read()
            if not ok:
                break
            img = resize(img)
            gray = background_frame(img)
            if getattr(cfg, "ground", None) and not cfg.ground.fixed:
                floors.append(None if old is None else motion(old, gray, box, True))
            moves.append(None if old is None else motion(old, gray, box))
            old = gray
            pose = np.full((33, 6), np.nan)
            if i in marks:
                chosen, pose = lock(detector, img, marks[i])
                if np.isfinite(pose).all():
                    tracker = chosen
                    seeds[i] = deepcopy(chosen)
            if not np.isfinite(pose).all() and tracker is not None:
                pose = tracker.step(detector, img)
            hues.append(tracker.hue if tracker else None)
            if np.isfinite(pose).all():
                box = pose[:, :2]
            poses.append(pose)
            if i % 5 == 0:
                progress(
                    int((65 if marks else 90) * (i + 1) / (cfg.end - cfg.start + 1))
                )
        if marks and not seeds:
            raise ValueError(
                "标记帧未识别到该运动员，请选全身更清晰的帧并点选上衣中央。"
            )
        backtrack(cap, detector, cfg.start, poses, seeds, hues)
        progress(91)
        # Only retry bounded gaps. A missing landing cannot be inferred from
        # the last visible pose, and must remain marked as untracked.
        anchors = [i for i, p in enumerate(poses) if np.isfinite(p).all()]
        for a, b in zip(anchors, anchors[1:]):
            if not 2 <= b - a <= max(3, round(0.45 * fps)):
                continue
            cap.set(cv2.CAP_PROP_POS_FRAMES, cfg.start + a + 1)
            for j in range(a + 1, b):
                ok, img = cap.read()
                if not ok:
                    break
                candidate = recover_between(
                    detector, img, poses[a], poses[b], (j - a) / (b - a), hues[a]
                )
                if candidate is not None:
                    poses[j] = candidate
    cap.release()
    return (
        np.array(poses),
        moves,
        floors,
        fps,
        [cfg.start + k for k in marks if k not in seeds],
    )


def smooth(raw, fps):
    good = np.isfinite(raw[:, :, 5]) & (raw[:, :, 5] > 0.35)
    missing = ~good.any(axis=1)
    for j in range(33):
        ids = np.where(good[:, j])[0]
        for a, b in zip(ids, ids[1:]):
            if (
                1 < b - a <= max(2, round(fps * 0.17) + 1)
                and np.linalg.norm(raw[a, j, :2] - raw[b, j, :2]) < 0.18
            ):
                raw[a + 1 : b, j] = np.linspace(raw[a, j], raw[b, j], b - a + 1)[1:-1]
                raw[a + 1 : b, j, 5] = 0.4
                good[a + 1 : b, j] = True
    sigma = max(0.55, fps * 0.018)
    denom = gaussian_filter1d(good.astype(float), sigma, axis=0)
    raw[:, :, :5] = gaussian_filter1d(
        np.where(good[:, :, None], raw[:, :, :5], 0), sigma, axis=0
    ) / np.maximum(denom[:, :, None], 1e-8)
    raw[:, :, 5] = np.where(good, raw[:, :, 5], 0)
    return raw, missing


def phases(raw, frames, fps):
    n = len(raw)
    valid = [i for i, f in enumerate(frames) if f.get("stable") is not None]
    if len(valid) < 0.65 * n:
        valid = [i for i, f in enumerate(frames) if f.get("com") is not None]
    if not valid:
        return np.linspace(0, n - 1, 7).astype(int).tolist(), False
    use_stable = all(frames[i].get("stable") is not None for i in valid)
    y = np.interp(
        np.arange(n),
        valid,
        [frames[i]["stable" if use_stable else "com"][1] for i in valid],
    )
    y = gaussian_filter1d(y, max(1, fps * 0.04))
    # Perspective drift in a pan can put a distant runner above the jump apex.
    valleys, props = find_peaks(-y, prominence=0.025, wlen=max(5, round(1.6 * fps)))
    apex = int(valleys[np.argmax(props["prominences"])]) if len(valleys) else 0
    if not len(valleys):
        # A jump may end behind the landing pad. Look for a rise before tracking ends.
        from scipy.ndimage import maximum_filter1d

        span = max(3, int(0.65 * fps) | 1)
        rise = maximum_filter1d(y, size=span, origin=span // 2, mode="nearest") - y
        apex = int(np.argmax(rise))
        if rise[apex] < 0.025:
            return np.linspace(0, n - 1, 7).astype(int).tolist(), False
    apex = int(np.clip(apex, 5, n - 2))
    foot = raw[:, 27:29, 1].max(axis=1)
    peaks = find_peaks(
        gaussian_filter1d(foot, max(1, fps * 0.025)),
        distance=max(1, 0.12 * fps),
        prominence=0.007,
    )[0]
    contacts = [int(i) for i in peaks if i < apex - 0.12 * fps and i > 0]
    plant = contacts[-1] if contacts else max(2, apex - round(0.42 * fps))
    plant = int(np.clip(plant, 2, apex - 3))
    prev = contacts[-2] if len(contacts) > 1 else max(1, plant - round(0.2 * fps))
    off = min(apex - 2, plant + max(1, round(0.12 * fps)))
    for i in range(plant + 1, apex - 1):
        if foot[plant] - foot[i] > 0.03:
            off = i
            break
    return [0, min(prev, plant - 1), plant, off, (off + apex) // 2, apex, n - 1], bool(
        len(contacts) > 1
        and len(valleys) > 0
        and max(props["prominences"]) > 0.04
        and use_stable
    )


def analyze(path, cfg, progress):
    H = plane(cfg.points) if cfg.points else None
    raw, moves, floors, fps, failed_marks = detect(path, cfg, progress)
    if len(raw) < 7 or not np.isfinite(raw).any():
        raise ValueError("未追踪到运动员，请换用全身清晰的视频或重新选择人物。")
    raw, missing = smooth(raw, fps)
    anchor = min(cfg.cal - cfg.start, len(raw) - 1)
    transforms = {anchor: np.eye(3)}
    for i in range(anchor + 1, len(raw)):
        if moves[i] is None:
            break
        transforms[i] = transforms[i - 1] @ np.linalg.inv(moves[i])
    for i in range(anchor, 0, -1):
        if moves[i] is None:
            break
        transforms[i - 1] = transforms[i] @ moves[i]
    frames = []
    for i, r in enumerate(raw):
        xy, p, q = r[:, :2], r[:, 2:5], r[:, 5]
        f = {
            "fromPrev": camera_step(moves[i]),
            "a": metrics(p, q),
            "q": q.round(2).tolist(),
            "interpolated": bool(missing[i] and q.any()),
        }
        if floors:
            f["groundPrev"] = camera_step(floors[i])
        frames.append(f)
        if not q.any():
            continue
        f.update(xy=xy.round(5).tolist(), p=(p - p[23:25].mean(0)).round(5).tolist())
        if MASS @ (q >= 0.5) < 0.90:
            continue
        valid_mass = MASS * (q >= 0.5)
        valid_mass /= valid_mass.sum()
        com = valid_mass @ xy
        f.update(
            com=com.tolist(), relative=(valid_mass @ p - p[23:25].mean(0)).tolist()
        )
        if i in transforms:
            ref = transform(transforms[i], com)
            if ref is None:
                continue
            f["stable"] = ref.tolist()
            if H is not None:
                point = transform(H, ref)
                if point is not None and 0 <= point[0] <= 1 and 0 <= point[1] <= 1.5:
                    f["projected"] = round(float(point[1] * cfg.bar), 1)
    events, reliable = phases(raw, frames, fps)
    leg = cfg.leg
    if leg == "自动":
        feet = raw[events[2], 27:29]
        leg = (
            "左右"[int(feet[:, 1].argmax())]
            if min(feet[:, 5]) > 0.5 and abs(feet[0, 1] - feet[1, 1]) > 0.015
            else "待确认"
        )
    return dict(
        frames=frames,
        failedMarks=failed_marks,
        events=events,
        leg=leg,
        reliable=reliable,
        coverage=round(100 * len(transforms) / len(raw)),
    )
