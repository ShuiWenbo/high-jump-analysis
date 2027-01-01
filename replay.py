"""90 fps motion-compensated playback. Never used as analysis input."""

from fractions import Fraction
from pathlib import Path
from threading import Lock
import subprocess

RATE = 90
OUTPUT = "replay90.mp4"
locks = {}
guard = Lock()


def render(folder: Path, fps: float, duration: float):
    with guard:
        lock = locks.setdefault(folder, Lock())
    output = folder / OUTPUT
    with lock:
        if output.exists():
            return output
        temp = folder / "replay90.partial.mp4"
        rate = Fraction(fps).limit_denominator(100000)
        count = round(duration * fps)
        total = -(-count * RATE // rate)
        if rate == RATE:
            return folder / "clip.mp4"
        # Pad the lookahead, including the last partial interval for high rates.
        filters = f"tpad=stop_mode=clone:stop={max(3, int(rate / RATE) + 2)},"
        if rate < RATE:
            filters += f"minterpolate=fps={RATE}:mi_mode=mci:me_mode=bidir:mc_mode=aobmc:me=epzs"
        else:
            filters += f"fps={RATE}:round=near"
        try:
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(folder / "clip.mp4"),
                    "-map",
                    "0:v:0",
                    "-an",
                    "-vf",
                    filters,
                    "-frames:v",
                    str(total),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "18",
                    "-pix_fmt",
                    "yuv420p",
                    "-movflags",
                    "+faststart",
                    str(temp),
                ],
                check=True,
            )
            frames = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=nb_frames",
                    "-of",
                    "csv=p=0",
                    str(temp),
                ]
            )
            if int(frames) != total:
                raise ValueError("incomplete replay")
            temp.replace(output)
        finally:
            temp.unlink(missing_ok=True)
    return output
