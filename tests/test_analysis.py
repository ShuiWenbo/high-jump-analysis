import unittest
import numpy as np
import cv2
from analysis import angle, MASS, plane, transform, motion, smooth, metrics


class Geometry(unittest.TestCase):
    def test_angle(self):
        origin = np.zeros(3)
        self.assertEqual(angle(np.eye(3)[0], origin, np.eye(3)[1]), 90)
        self.assertEqual(angle(np.eye(3)[0], origin, -np.eye(3)[0]), 180)
        self.assertIsNone(angle(origin, origin, origin))

    def test_mass(self):
        self.assertAlmostEqual(MASS.sum(), 1)
        np.testing.assert_allclose(MASS @ np.tile([2, 4, 8], (33, 1)), [2, 4, 8])
        self.assertAlmostEqual(MASS[25], MASS[26])

    def test_plane(self):
        pts = [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]
        np.testing.assert_allclose(
            transform(plane(pts), [0.5, 0.5]), [0.5, 0.5], atol=1e-6
        )
        with self.assertRaises(ValueError):
            plane([pts[0]] * 4)

    def test_pan(self):
        a = np.random.default_rng(0).integers(0, 256, (320, 640), dtype=np.uint8)
        b = cv2.warpAffine(a, np.float32([[1, 0, 9], [0, 1, 4]]), (640, 320))
        np.testing.assert_allclose(
            transform(motion(a, b, None), [0, 0]), [9 / 640, 4 / 320], atol=0.001
        )
        self.assertIsNone(motion(a * 0, b, None))

    def test_gap(self):
        a = np.ones((15, 33, 6))
        a[1] = np.nan
        a[4:12] = np.nan
        r, _ = smooth(a, 30)
        self.assertEqual(r[1, 1, 5], 0.4)
        self.assertEqual(r[5, 1, 5], 0)
        self.assertIsNone(metrics(r[5, :, 2:5], r[5, :, 5])["右膝"])

    def test_jump_with_camera_drift(self):
        from analysis import phases

        raw = np.ones((140, 33, 6))
        t = np.arange(len(raw))
        y = 0.3 + 0.003 * t - 0.24 * np.exp(-(((t - 116) / 9) ** 2))
        frames = [{"stable": [0.5, v]} for v in y]
        events, _ = phases(raw, frames, 30)
        self.assertLess(abs(events[5] - 116), 3)

    def test_no_interpolation_across_people(self):
        a = np.ones((6, 33, 6))
        a[1:4] = np.nan
        a[4:, :, 0] = 0.1
        r, _ = smooth(a, 30)
        self.assertEqual(r[2, 11, 5], 0)

    def test_jersey_not_mat(self):
        from tracking import jersey_center

        hsv = np.zeros((160, 160, 3), dtype=np.uint8)
        hsv[57:81, 53:69] = [16, 175, 210]
        hsv[65:114, 80:150] = [16, 175, 210]
        point = jersey_center(hsv, np.array([65.0, 68.0]), 30, 17)
        np.testing.assert_allclose(point, [60.5, 68.5])
        self.assertIsNone(jersey_center(hsv, np.array([115.0, 93.0]), 30, 17))

    def test_recovery_rejects_identity_change(self):
        from tracking import recover_between

        a = np.zeros((33, 6))
        a[[11, 12], 1] = 0.25
        a[[23, 24], 1] = 0.4
        b = a.copy()
        b[:, 0] = 0.9
        self.assertIsNone(
            recover_between(None, np.zeros((200, 200, 3), np.uint8), a, b, 0.5, None)
        )
