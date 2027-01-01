"""Track outwards from user-selected source frames, with bounded decode memory."""

import cv2
import numpy as np
from tracking import Tracker


def resize(img):
    h, w = img.shape[:2]
    return cv2.resize(img, (min(1440, w), round(min(1440, w) * h / w)))


def reverse_frames(cap, offset, high, low):
    while high >= low:
        first = max(low, high - 11)
        cap.set(cv2.CAP_PROP_POS_FRAMES, offset + first)
        batch = []
        for k in range(first, high + 1):
            ok, img = cap.read()
            if not ok:
                break
            batch.append((k, resize(img)))
        yield from reversed(batch)
        high = first - 1


def marks_for(cfg):
    return {m.frame - cfg.start: (m.x, m.y) for m in getattr(cfg, "marks", [])}


def backtrack(cap, detector, start, poses, seeds, hues):
    # Each successful mark owns the adjacent half-interval. Continue through
    # forward gaps, but do not overwrite an earlier manual lock.
    previous = None
    for index, seed in sorted(seeds.items()):
        if index:
            stop = 0 if previous is None else previous + 1
            midpoint = stop if previous is None else (previous + index) // 2 + 1
            gaps = [k for k in range(stop, midpoint) if not np.isfinite(poses[k]).all()]
            low = min(gaps, default=midpoint)
            for k, img in reverse_frames(cap, start, index - 1, low):
                pose = seed.step(detector, img)
                if not np.isfinite(pose).all():
                    continue
                if k >= midpoint or not np.isfinite(poses[k]).all():
                    poses[k] = pose
                    hues[k] = seed.hue
        previous = index


def lock(detector, img, point):
    tracker = Tracker(point)
    pose = tracker.step(detector, img)
    return tracker, pose
