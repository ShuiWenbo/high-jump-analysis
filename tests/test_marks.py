import unittest
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
from anchors import marks_for, backtrack


class TestMarks(unittest.TestCase):
    def test_absolute_video_frames(self):
        cfg = SimpleNamespace(
            start=15,
            marks=[
                SimpleNamespace(frame=25, x=0.4, y=0.5),
                SimpleNamespace(frame=17, x=0.23, y=0.43),
            ],
        )
        self.assertEqual(marks_for(cfg), {10: (0.4, 0.5), 2: (0.23, 0.43)})

    def test_backward_pass(self):
        class Seed:
            hue = 23

            def step(self, d, img):
                return np.full((33, 6), 23.0)

        poses = [np.full((33, 6), 1.0) for _ in range(12)]
        poses[3][:] = np.nan
        hues = [None] * 12
        with patch(
            "anchors.reverse_frames",
            lambda c, s, h, l: ((i, None) for i in range(h, l - 1, -1)),
        ):
            backtrack(None, None, 15, poses, {2: Seed(), 10: Seed()}, hues)
        self.assertEqual(
            [p[0, 0] for p in poses], [23, 23, 1, 23, 1, 1, 1, 23, 23, 23, 1, 1]
        )
