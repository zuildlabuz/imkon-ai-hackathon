"""Build playback-only tracks from the UzSLR sign_videos at 23c8bdc.

Usage: python scripts/pack-uzslr-motion.py /path/to/web_app/sign_videos
Requires mediapipe 0.10.21, numpy 1.26.4 and opencv-contrib-python 4.11.
See public/vision/sign-motion/uzslr-motion.json for source and attribution.
"""
import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public/vision/sign-motion'
POSE = [0, 11, 12, 13, 14, 15, 16, 23, 24]
FACE = [33, 133, 159, 145, 362, 263, 386, 374, 70, 105, 107, 300, 334, 336]
HANDS = [slice(9, 30), slice(30, 51)]


def xyz(group, ids):
    if group is None:
        return np.full((len(ids), 3), np.nan)
    return np.array([(group.landmark[i].x, group.landmark[i].y, group.landmark[i].z)
                     for i in ids])


def extract(path):
    from mediapipe.python.solutions.holistic import Holistic

    cap = cv2.VideoCapture(str(path))
    frames = []
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        expected = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        with Holistic(model_complexity=1, smooth_landmarks=True) as tracker:
            while True:
                ok, image = cap.read()
                if not ok:
                    break
                result = tracker.process(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
                joints = np.concatenate([xyz(result.pose_landmarks, POSE),
                                         xyz(result.left_hand_landmarks, range(21)),
                                         xyz(result.right_hand_landmarks, range(21)),
                                         xyz(result.face_landmarks, FACE)])
                # Same shoulder-space layout as pack-sign-motion.py. MediaPipe
                # hand z is wrist-relative and pose z is hip-relative.
                scale = np.linalg.norm(joints[1, :2] - joints[2, :2])
                if scale > .05:
                    joints[:, :2] -= joints[1:3, :2].mean(axis=0)
                    joints /= scale
                else:
                    joints[:] = np.nan
                frames.append(joints)
    finally:
        cap.release()
    if len(frames) != expected or not frames or fps <= 0:
        raise ValueError(f'Incomplete source: {path}')
    return np.array(frames), fps


def hand_status(frames, hand, wrist):
    # Compare distances in units of shoulder width, correcting for 16:9 pixels.
    root = frames[:, hand.start]
    gap = np.linalg.norm((frames[:, wrist, :2] - root[:, :2]) * [1, 9/16], axis=1)
    palm = np.linalg.norm((frames[:, hand.start + 9] - root) * [1, 9/16, 1], axis=1)
    tracked = (gap < .55) & (palm > .06) & (palm < .52)
    # At rest the hands are often below the frame. Don't count them as a
    # dropout or extrapolate a signing handshape to those frames.
    raised = frames[:, wrist, 1] < 1.45
    return tracked, raised


def recover(path, raw):
    # Holistic occasionally drops one hand when wrists cross. Try a fresh
    # palm detection and use it only when the anatomical wrist is unambiguous.
    from mediapipe.python.solutions.hands import Hands
    from mediapipe.python.solutions.pose import Pose

    missing = []
    for wrist, hand in enumerate(HANDS, start=5):
        tracked, raised = hand_status(raw, hand, wrist)
        missing.append(raised & ~tracked)
    cap = cv2.VideoCapture(str(path))
    try:
        with Pose(static_image_mode=True) as pose, Hands(
                static_image_mode=True, min_detection_confidence=.35) as hands:
            for i, frame in enumerate(raw):
                ok, image = cap.read()
                if not ok:
                    raise ValueError(path)
                if not (missing[0][i] or missing[1][i]):
                    continue
                rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
                body = xyz(pose.process(rgb).pose_landmarks, POSE)
                scale = np.linalg.norm(body[1, :2] - body[2, :2])
                if not scale > .05:
                    continue
                for detected in hands.process(rgb).multi_hand_landmarks or []:
                    joints = xyz(detected, range(21))
                    joints[:, :2] -= body[1:3, :2].mean(axis=0)
                    joints /= scale
                    distance = np.linalg.norm((joints[0, :2] - frame[5:7, :2]) * [1, 9/16], axis=1)
                    side = np.argmin(distance)
                    if (missing[side][i] and distance[side] < .32 and
                            distance[side] + .075 < distance[1-side]):
                        frame[HANDS[side]] = joints
                        missing[side][i] = False
    finally:
        cap.release()


def clean(raw, fps):
    frames = raw.copy()
    if not np.isfinite(frames[:, :9]).all():
        return None
    # A hand across the eyes can briefly occlude the brow landmarks.
    face = frames[:, 51:].reshape(len(frames), -1)
    visible = np.isfinite(face).all(axis=1)
    if (~visible).sum() > fps * .14 or not visible.any():
        return None
    if not visible.all():
        for column in face.T:
            column[~visible] = np.interp(np.flatnonzero(~visible), np.flatnonzero(visible), column[visible])
    counts = []
    for wrist, hand in enumerate(HANDS, start=5):
        tracked, raised = hand_status(frames, hand, wrist)
        counts.append([int((tracked & raised).sum()), int(raised.sum())])
        # A long gap while signing could change a sign. Preserve the original
        # video in that case instead of guessing a gesture.
        valid = np.flatnonzero(tracked)
        missing = np.flatnonzero(raised & ~tracked)
        if len(missing) > .4 * raised.sum() or len(valid) < 6:
            return None
        if len(missing) and np.abs(missing[:, None] - valid).min(axis=1).max() > .14 * fps:
            return None
        frames[~tracked, hand] = 0
        # Bridge short gaps in wrist-relative space. Position follows the
        # measured pose wrist, so fingers don't drift behind a moving arm.
        for i in missing:
            before = valid[valid < i]
            after = valid[valid > i]
            start = before[-1] if len(before) else valid[0]
            end = after[0] if len(after) else valid[-1]
            t = (i - start) / (end - start) if start != end else 0
            first, last = frames[start, hand], frames[end, hand]
            joints = (first - first[0]) * (1 - t) + (last - last[0]) * t
            joints[:, :2] += frames[i, wrist, :2]
            frames[i, hand] = joints
    if not np.isfinite(frames).all() or max(c[0] for c in counts) < 10:
        return None
    return frames, counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--cache', type=Path, help='Cache raw landmarks outside public/')
    args = parser.parse_args()
    if args.cache:
        args.cache.mkdir(parents=True, exist_ok=True)
    cv2.setNumThreads(1)
    index = json.loads((OUT / 'index.json').read_text())
    keys = {name.lower().replace('‘', "'").replace('’', "'") for name in index}
    pack, tracks, sources = bytearray(), {}, {}
    for video in sorted((OUT / 'uzslr').glob('*.mp4')):
        label = video.stem
        if label.replace('_', ' ').replace('poezd', 'poyezd') in keys:
            continue
        path = args.source / video.name
        if not path.exists():
            print(label, 'no RGB source')
            continue
        sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
        cache = args.cache / (sha256 + '.npz') if args.cache else None
        if cache and cache.exists():
            with np.load(cache, allow_pickle=False) as saved:
                raw, fps = saved['raw'], float(saved['fps'])
        else:
            raw, fps = extract(path)
            if cache:
                np.savez_compressed(cache, raw=raw, fps=fps)
        result = clean(raw, fps)
        if not result:
            retry = args.cache / (sha256 + '-retry.npy') if args.cache else None
            if retry and retry.exists():
                raw = np.load(retry, allow_pickle=False)
            else:
                recover(path, raw)
                if retry:
                    np.save(retry, raw)
            result = clean(raw, fps)
        if not result:
            print(label, 'incomplete hand tracking, keep video')
            continue
        frames, counts = result
        points = np.clip(np.round(frames * 1024), -32767, 32767).astype('<i2')
        points[1:] = np.diff(points, axis=0)
        tracks[label] = ['extra', len(pack) // 2, len(frames), round(len(frames) / fps, 3)]
        sources[video.name] = {'sha256': sha256, 'trackedOfRaised': counts}
        pack.extend(points.tobytes())
    if not pack:
        raise ValueError('No usable sign videos found')
    (OUT / 'extra.bin').write_bytes(pack)
    rows = [f'  {json.dumps(key)}: {json.dumps(value)}' for key, value in tracks.items()]
    (ROOT / 'src/uzslr-motion.js').write_text(
        '// Generated by scripts/pack-uzslr-motion.py. Playback only.\n'
        'export const uzslrMotion = {\n' + ',\n'.join(rows) + '\n};\n')
    revision = '23c8bdcac9fedde497626656d3656e8ff7477208'
    source = 'https://github.com/akkomron/uzslr-isolated-dynamic/tree/' + revision
    manifest = {
        'source': source + '/web_app/sign_videos',
        'author': 'Komron / UzSLR',
        'license': 'The author’s Hugging Face Space lists MIT. No separate license for these clips was found in the GitHub repository.',
        'metadata': 'https://huggingface.co/spaces/akkomron/uzslr/blob/main/README.md',
        'generation': source + '/generative',
        'method': 'MediaPipe Holistic and Hands XYZ estimates from MusePose renderings of signer10. Not measured depth or recognition templates.',
        'trackedOfRaised': 'Observed and raised frame counts for each hand, left then right, before filling short gaps.',
        'files': sources,
    }
    (OUT / 'uzslr-motion.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(len(tracks), 'playback tracks,', len(pack), 'bytes')


if __name__ == '__main__':
    main()
