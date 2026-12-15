"""Build a separate geometric cross-check for the 38 extra UzSLR signs.

Usage: python scripts/pack-uzslr-camera.py /path/to/web_app/sign_videos
Optional --cache reads unmodified extract() output from pack-uzslr-motion.py.
Source and dependencies are the same as for that script. These RGB clips
are MusePose renderings (see uzslr-motion.json), not independent signers.
Never use these comparisons as the sole basis for speech.
"""
import argparse
import hashlib
import json
from pathlib import Path
import runpy

import cv2
import numpy as np

source = runpy.run_path(str(Path(__file__).with_name('pack-uzslr-motion.py')))
root = Path(__file__).resolve().parents[1]
dest = root / 'public/vision/sign-motion'
tips = np.array([0, 4, 8, 12, 16, 20])


def pack(raw, width, height):
    if raw.shape != (32, 65, 3):
        raise ValueError(f'Expected 32 raw frames, got {raw.shape}')
    # No interpolation, avatar corrections or extrapolation of missing hands.
    # As in the live collector, sample by time across frames with a visible hand.
    valid = np.stack([source['hand_status'](raw, hand, wrist)[0]
                      for wrist, hand in enumerate(source['HANDS'], 5)], axis=1)
    seen = np.flatnonzero(valid.any(axis=1))
    if len(seen) < 8:
        raise ValueError('Too few observed frames')
    times = np.linspace(seen[0], seen[-1], 24)
    nearest = seen[np.abs(seen[:, None] - times).argmin(axis=0)]
    xy = raw[:, np.stack([9 + tips, 30 + tips]), :2].copy()
    xy[~valid] = 0
    # bodyPoints() maps live frames into the 16:9 dictionary coordinate space.
    # extract() already centered each frame on its shoulders.
    scale = np.array([1, (16 / 9) * height / width])
    span = np.linalg.norm((raw[:, 1, :2] - raw[:, 2, :2]) * scale, axis=1)
    coords = xy[nearest] * scale / span[nearest, None, None, None]
    if not np.isfinite(coords).all() or np.abs(coords).max() >= 31:
        raise ValueError('Invalid hand coordinates')
    return np.rint(coords * 1024).astype('<i2').reshape(24, 24)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--cache', type=Path)
    args = parser.parse_args()
    cv2.setNumThreads(1)
    files = json.loads((dest / 'uzslr-motion.json').read_text())['files']
    module = (root / 'src/uzslr-motion.js').read_text()
    labels = list(json.loads(module.split('export const uzslrMotion = ', 1)[1].strip().rstrip(';')))
    if len(labels) != 38 or [label + '.mp4' for label in labels] != list(files):
        raise ValueError('Unexpected label order')
    rows = []
    for filename, record in files.items():
        path = args.source / filename
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != record['sha256']:
            raise ValueError(f'Expected the pinned RGB clip for {filename}')
        cap = cv2.VideoCapture(str(path))
        width, height = cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
        cap.release()
        if width <= 0 or height <= 0:
            raise ValueError(f'Unreadable dimensions for {filename}')
        cache = args.cache / (digest + '.npz') if args.cache else None
        if cache and cache.is_file():
            with np.load(cache, allow_pickle=False) as saved:
                raw = saved['raw']
        else:
            raw, _ = source['extract'](path)
        rows.append(pack(raw, width, height))
    # Object.keys(uzslrMotion) order, 24 frames per label, 12 xy pairs
    # (left wrist + fingertips, then right), signed LE int16, no deltas.
    payload = b''.join(row.tobytes() for row in rows)
    (dest / 'uzslr-camera.bin').write_bytes(payload)
    print(len(rows), len(payload), hashlib.sha256(payload).hexdigest())


if __name__ == '__main__':
    main()
