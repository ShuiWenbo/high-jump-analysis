"""Run the pose detector on a moving, upright crop, then undo both transforms."""

import cv2
import numpy as np

CORE = [11, 12, 23, 24]


def torso(xy):
    return xy[CORE].mean(0)


def size(xy):
    return np.linalg.norm(xy[11:13].mean(0) - xy[23:25].mean(0))


def crop_detector(detector, img, center, side, angle):
    import mediapipe as mp

    M = cv2.getRotationMatrix2D(tuple(center), float(angle), 384 / side)
    M[:, 2] += 192 - center
    crop = cv2.warpAffine(img, M, (384, 384), borderMode=cv2.BORDER_REPLICATE)
    out = detector.detect(
        mp.Image(
            image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        )
    )
    inv = cv2.invertAffineTransform(M)
    for image, world in zip(out.pose_landmarks, out.pose_world_landmarks):
        pose = np.array(
            [
                [a.x, a.y, b.x, b.y, b.z, min(a.visibility, a.presence)]
                for a, b in zip(image, world)
            ]
        )
        pose[:, :2] = pose[:, :2] * 384 @ inv[:, :2].T + inv[:, 2]
        pose[:, 2:4] = pose[:, 2:4] @ inv[:, :2].T * (384 / side)
        yield pose


def predict(gray, prev, last):
    xy = last[:, :2]
    pts = np.float32([*xy[CORE], torso(xy), *xy[11:17], *xy[25:29]])
    nxt, ok, err = cv2.calcOpticalFlowPyrLK(prev, gray, pts, None, winSize=(15, 15))
    valid = (ok[:, 0] > 0) & (err[:, 0] < 45)
    shift = np.median((nxt - pts)[valid], axis=0) if valid.sum() >= 3 else np.zeros(2)
    return torso(xy) + shift


def jersey_center(hsv, predicted, scale, hue):
    # Nearby regions of the same colour (e.g. landing mats) must not pull
    # the estimate away from a smaller, moving shirt.
    x, y = predicted.astype(int)
    radius = int(2.5 * scale)
    left, top = max(0, x - radius), max(0, y - radius)
    roi = hsv[top : y + radius, left : x + radius]
    if not roi.size:
        return None
    diff = abs(roi[:, :, 0].astype(float) - hue)
    mask = np.uint8(
        (np.minimum(diff, 180 - diff) < 9) & (roi[:, :, 1] > 90) & (roi[:, :, 2] > 70)
    )
    _, _, stats, centers = cv2.connectedComponentsWithStats(mask)
    choices = []
    for (_, _, w, h, area), pos in zip(stats[1:], centers[1:]):
        if not 0.035 * scale**2 < area < 0.94 * scale**2 or max(w, h) > 1.55 * scale:
            continue
        pos = pos + [left, top]
        distance = np.linalg.norm(pos - predicted) / scale
        if distance < 0.93:
            choices.append(
                (distance + 0.12 * abs(np.log(area / (scale**2 * 0.25))), pos)
            )
    if choices:
        return min(choices, key=lambda c: c[0])[1]


class Tracker:
    def __init__(self, target):
        self.target = target
        self.velocity = np.zeros(2)
        self.estimate = None
        self.recovering = False
        self.hue = None
        self.last = None
        self.prev = None
        self.scale = None
        self.misses = 0

    def step(self, detector, img):
        h, w = img.shape[:2]
        dims = np.array([w, h])
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        best = None
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        if self.last is None:
            center = dims * (self.target if self.target is not None else [0.5, 0.5])
            trials = [(h * 0.65, 0), (max(w, h), 0), (h * 0.36, 0)]
            if self.target is not None:
                trials.extend(
                    (h * size, deg)
                    for size in (0.25, 0.42, 0.65)
                    for deg in (0, 90, -90, 45, -45, 180)
                )
        else:
            center = predict(gray, self.prev, self.last)
            vec = self.last[11:13, :2].mean(0) - self.last[23:25, :2].mean(0)
            angle = np.degrees(np.arctan2(vec[0], -vec[1]))
            if self.recovering:
                center = self.estimate + self.velocity
                if self.hue is not None:
                    candidate = jersey_center(hsv, center, self.scale, self.hue)
                    if candidate is not None:
                        center = candidate
                    elif self.misses >= 4:
                        center = self.estimate + 0.25 * self.velocity
                center = np.clip(center, [0, 0], dims - 1)
            elif self.hue is not None:
                # A saturated jersey offers an additional cue during a fast pan.
                x, y = center.astype(int)
                rad = int(self.scale * 1.2)
                x0, y0 = max(0, x - rad), max(0, y - rad)
                roi = hsv[y0 : y + rad, x0 : x + rad]
                diff = abs(roi[:, :, 0].astype(float) - self.hue)
                ys, xs = np.where(
                    (np.minimum(diff, 180 - diff) < 9)
                    & (roi[:, :, 1] > 95)
                    & (roi[:, :, 2] > 70)
                )
                if len(xs) > self.scale**2 * 0.09:
                    center = 0.15 * center + 0.85 * np.array(
                        [x0 + np.median(xs), y0 + np.median(ys)]
                    )
            side = self.scale * (7.5 if self.scale < 26 else 5.4)
            trials = [
                (side, angle),
                (side * 1.5, 0),
                (side * 1.15, 0),
                (side * 0.85, angle + 35),
                (side, angle - 45),
                (side * 0.84, 90),
                (side * 0.84, -90),
                (side * 0.75, 0),
                (side * 0.77, 65),
                (side * 0.77, -65),
                (side, 180),
            ]
            if self.recovering:
                # Fine roll offsets matter for athletes seen from behind.
                trials.extend(
                    (self.scale * k, a) for k in (5.0, 6.0, 7.0, 8.0) for a in (15, -15)
                )
                trials.extend(
                    [(side * 0.64, a) for a in (0, 30, -30, 90, -90, 120, -120)]
                )
        for j, (side, angle) in enumerate(trials):
            if self.misses > 10 and j >= 2:
                break
            for pose in crop_detector(detector, img, center, side, angle):
                xy = pose[:, :2]
                length = size(xy)
                if (
                    not np.isfinite(pose).all()
                    or min(pose[CORE, 5]) < 0.45
                    or length < 9
                ):
                    continue
                dist = np.linalg.norm(torso(xy) - center)
                x, y = torso(xy).astype(int)
                if not (0 <= x < w and 0 <= y < h):
                    continue
                rad = max(3, int(length * 0.32))
                roi = hsv[max(y - rad, 0) : y + rad, max(x - rad, 0) : x + rad]
                if self.hue is not None:
                    delta = abs(roi[:, :, 0].astype(float) - self.hue)
                    if (
                        (np.minimum(delta, 180 - delta) < 9)
                        & (roi[:, :, 1] > 70)
                        & (roi[:, :, 2] > 60)
                    ).mean() < 0.16:
                        continue
                confidence = pose[[*CORE, 13, 14, 25, 26, 27, 28], 5].mean()
                if self.last is None:
                    if self.target is not None and dist > min(length * 1.1, 0.12 * h):
                        continue
                    score = (
                        confidence
                        + 0.6 * length / h
                        - dist / h * (1 if self.target is not None else 0.35)
                    )
                else:
                    if self.recovering and dist > self.scale * 0.49:
                        continue
                    ratio = length / self.scale
                    if not 0.42 < ratio < 1.65 or dist > self.scale * min(
                        0.72 + 0.17 * self.misses, 1.75
                    ):
                        continue
                    score = (
                        confidence - 0.32 * dist / self.scale - 0.22 * abs(1 - ratio)
                    )
                if best is None or score > best[0]:
                    best = (score, pose)
            if best is not None and best[0] > 0.79:
                break
        if best is None:
            if self.estimate is not None:
                if self.recovering:
                    self.velocity = 0.55 * self.velocity + 0.45 * (
                        center - self.estimate
                    )
                    self.estimate = center
                elif self.misses >= 1:
                    self.recovering = True
                    self.estimate += self.velocity * (self.misses + 1)
            self.misses += 1
            return np.full((33, 6), np.nan)
        pose = best[1]
        if self.last is None and self.target is not None:
            x, y = torso(pose[:, :2]).astype(int)
            roi = hsv[max(0, y - 5) : y + 5, max(0, x - 5) : x + 5]
            if np.median(roi[:, :, 1]) > 120 and np.median(roi[:, :, 2]) > 85:
                self.hue = float(np.median(roi[:, :, 0]))
        if self.last is not None:
            new_center = torso(pose[:, :2])
            if self.recovering:
                new_center = 0.7 * center + 0.3 * new_center
            self.velocity = 0.55 * self.velocity + 0.45 * (new_center - self.estimate)
            self.estimate = new_center
        else:
            self.estimate = torso(pose[:, :2])
        self.last = pose.copy()
        self.prev = gray
        self.misses = 0
        length = size(pose[:, :2])
        self.scale = length if self.scale is None else 0.78 * self.scale + 0.22 * length
        pose[:, :2] /= dims
        return pose


def recover_between(detector, img, start, end, fraction, hue):
    """Re-detect in a bounded gap using both valid endpoints for localization."""
    h, w = img.shape[:2]
    dims = np.array([w, h])
    a, b = start[:, :2] * dims, end[:, :2] * dims
    scale = max(size(a), size(b))
    if scale < 10 or np.linalg.norm(torso(a) - torso(b)) > scale * 3:
        return None
    center = torso(a) * (1 - fraction) + torso(b) * fraction
    if hue is not None:
        shirt = jersey_center(cv2.cvtColor(img, cv2.COLOR_BGR2HSV), center, scale, hue)
        if shirt is not None:
            center = shirt
        else:
            # If the shirt touches a larger object, restrict the colour search
            # to the expected torso area between the two verified frames.
            x, y = center.astype(int)
            r = int(0.67 * scale)
            x0, y0 = max(0, x - r), max(0, y - r)
            roi = img[y0 : y + r, x0 : x + r]
            if not roi.size:
                return None
            h0, s0, v0 = cv2.split(cv2.cvtColor(roi, cv2.COLOR_BGR2HSV))
            delta = abs(h0.astype(float) - hue)
            ys, xs = np.where(
                (np.minimum(delta, 180 - delta) < 9) & (s0 > 95) & (v0 > 70)
            )
            if len(xs) > 0.1 * scale**2:
                center = np.array([x0 + np.median(xs), y0 + np.median(ys)])
    # Attenuate distractors outside a soft ellipse. Keep the original pixels
    # near the body, and reject implausible detections at the mask boundary.
    x, y = center.astype(int)
    radius = round(4.5 * scale)
    left, top = max(0, x - radius), max(0, y - radius)
    region = img[top : y + radius, left : x + radius]
    if not region.size:
        return None
    local = center - [left, top]
    yy, xx = np.ogrid[: region.shape[0], : region.shape[1]]
    alpha = np.clip(
        2
        - ((xx - local[0]) / (1.12 * scale)) ** 2
        - ((yy - local[1] - 0.36 * scale) / (2.55 * scale)) ** 2,
        0,
        1,
    )[:, :, None]
    region = np.uint8(alpha * region + (1 - alpha) * 110)
    best = None
    for k, angle in [
        (7, 0),
        (6, 0),
        (8, 15),
        (7, -15),
        (6, 15),
        (5, 0),
        (8, 0),
        (6, -15),
    ]:
        for p in crop_detector(detector, region, local, scale * k, angle):
            xy = p[:, :2]
            dist = np.linalg.norm(torso(xy) - local) / scale
            ratio = size(xy) / scale
            quality = p[[*CORE, 13, 14, 25, 26, 27, 28], 5].mean()
            if (
                not np.isfinite(p).all()
                or dist > 0.38
                or not 0.65 < ratio < 1.4
                or quality < 0.62
                or min(p[CORE, 5]) < 0.6
            ):
                continue
            score = quality - 0.5 * dist - 0.25 * abs(1 - ratio)
            if best is None or score > best[0]:
                best = (score, p)
        if best and best[0] > 0.78:
            break
    if best:
        p = best[1]
        p[:, :2] = (p[:, :2] + [left, top]) / dims
        return p
