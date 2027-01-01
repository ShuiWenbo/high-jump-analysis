#!/bin/sh
set -eu
cd "$(dirname "$0")"
for tool in python3 npm ffmpeg ffprobe; do command -v "$tool" >/dev/null || { echo "缺少 $tool"; exit 1; }; done
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
mkdir -p models
fetch() {
 if [ ! -s "$2" ]; then
   curl -fSL "$1" -o "$2.tmp"
   mv "$2.tmp" "$2"
 fi
}
fetch https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task models/pose.task
fetch https://raw.githubusercontent.com/freemocap/skellyforge/b96272b1ef06546c1a55d404a5f4a92f1fad1b0f/skellyforge/skellymodels/tracker_info/mediapipe_model_info.yaml models/body.yaml
npm ci
npm run build
