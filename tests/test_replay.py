import subprocess
import tempfile
import unittest
from pathlib import Path

from replay import render


class Replay(unittest.TestCase):
    def test_output_frames(self):
        for fps, count, expected in [
            ("24", 7, 27),
            ("30", 9, 27),
            ("60", 11, 17),
            ("90", 11, 11),
            ("120", 10, 8),
            ("30000/1001", 10, 31),
        ]:
            with self.subTest(fps=fps), tempfile.TemporaryDirectory() as tmp:
                from fractions import Fraction

                folder = Path(tmp)
                source = folder / "clip.mp4"
                subprocess.run(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        f"testsrc2=size=128x96:rate={fps}",
                        "-frames:v",
                        str(count),
                        "-c:v",
                        "libx264",
                        str(source),
                    ],
                    check=True,
                )
                rate = float(Fraction(fps))
                out = render(folder, rate, count / rate)
                meta = subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-select_streams",
                        "v:0",
                        "-show_entries",
                        "stream=avg_frame_rate,nb_frames",
                        "-of",
                        "csv=p=0",
                        str(out),
                    ]
                )
                self.assertEqual(meta.strip().decode(), f"90/1,{expected}")
                self.assertEqual(out == source, fps == "90")
