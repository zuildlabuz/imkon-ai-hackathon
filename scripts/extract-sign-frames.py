"""Extract the landmarks used by both Uzbek sign models from a local video."""
import argparse
import json
import math
from pathlib import Path

import cv2
from mediapipe.python.solutions.holistic import Holistic


FACE = {
    0, 61, 185, 40, 39, 37, 267, 269, 270, 409, 291, 146, 91, 181,
    84, 17, 314, 405, 321, 375, 78, 191, 80, 81, 82, 13, 312, 311,
    310, 415, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 1, 2,
    98, 327, 33, 7, 163, 144, 145, 153, 154, 155, 133, 246, 161, 160,
    159, 158, 157, 173, 263, 249, 390, 373, 374, 380, 381, 382, 362,
    466, 388, 387, 386, 385, 384, 398, 70, 105, 107, 300, 334, 336,
}


def landmarks(group, indices=None, include_visibility=False):
    if group is None:
        return None
    points = []
    for index, point in enumerate(group.landmark):
        if indices is not None and index not in indices:
            points.append(None)
            continue
        value = {axis: round(getattr(point, axis), 6) for axis in ("x", "y", "z")}
        if include_visibility:
            value["visibility"] = round(point.visibility, 5)
        points.append(value)
    return points


def extract(video, output, region):
    capture = cv2.VideoCapture(str(video))
    try:
        fps = capture.get(cv2.CAP_PROP_FPS)
        if not capture.isOpened() or not math.isfinite(fps) or fps <= 0:
            raise ValueError("Could not determine the video frame rate")
        frame = 0
        sample = 0
        with Holistic(model_complexity=1, smooth_landmarks=True) as tracker, output.open("x") as stream:
            while capture.grab():
                timestamp = frame / fps
                frame += 1
                if timestamp + 1e-5 < sample / 10:
                    continue
                sample = math.floor((timestamp + 1e-5) * 10) + 1
                ok, image = capture.retrieve()
                if not ok:
                    raise ValueError(f"Could not decode frame {frame}")
                height, width = image.shape[:2]
                if region != "full":
                    w, h = max(1, round(width * .38)), max(1, round(height * .6))
                    x = width - w if region == "right" else 0
                    image = image[height-h:, x:x+w]
                h, w = image.shape[:2]
                if w > 640:
                    image = cv2.resize(image, (640, max(1, round(h * 640 / w))))
                result = tracker.process(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
                packed = {
                    "faceLandmarks": landmarks(result.face_landmarks, FACE),
                    "leftHandLandmarks": landmarks(result.left_hand_landmarks),
                    "rightHandLandmarks": landmarks(result.right_hand_landmarks),
                    "poseLandmarks": landmarks(result.pose_landmarks, include_visibility=True),
                }
                stream.write(json.dumps([round(timestamp * 1000), packed], separators=(",", ":")) + "\n")
        print(f"{frame/fps:.1f} seconds processed")
    finally:
        capture.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path, help="New JSONL file")
    parser.add_argument("--region", choices=("full", "left", "right"), default="full")
    args = parser.parse_args()
    cv2.setNumThreads(1)
    extract(args.video, args.output, args.region)
