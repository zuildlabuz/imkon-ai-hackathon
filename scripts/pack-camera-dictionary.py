"""Build the local hand-matching index from MIT Uzbek Sign Language AI (2fec946)."""
import argparse
import hashlib
import json
import re
from pathlib import Path

import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
root = parser.parse_args().source
dest = Path(__file__).resolve().parents[1] / 'public/vision'
labels = json.loads((dest / 'uzsl-bigru-labels.json').read_text())
ids = {label: i for i, label in enumerate(labels)}
# Each row is a class ID followed by 24 times × 2 hands × 6 joints × (x,y).
# Include all recordings of a sign, even if the avatar uses only one exemplar.
rows = []
for record in json.loads((root / 'labels_map.json').read_text()).values():
    name = re.sub(r'\s*\(\d+\)$', '', record['word']).strip()
    path = root / 'dataset_npy' / record['category'] / record['npy_file']
    if not path.is_file():
        continue
    sequence = np.load(path, allow_pickle=False)
    if sequence.ndim != 2 or sequence.shape[1] != 300 or not np.isfinite(sequence).all():
        raise ValueError(path.name)
    points = sequence[:,132:258].reshape(-1,2,21,3)
    sampled = points[np.linspace(0,len(sequence)-1,24).round().astype(int)]
    xy = sampled[:, :, [0,4,8,12,16,20], :2]
    row = np.clip(np.round(xy*1024),-32767,32767).astype('<i2').reshape(24,24)
    row[1:] = np.diff(row,axis=0)
    rows.append([ids[name], *row.ravel()])
if len(rows) != 1556 or {row[0] for row in rows} != set(range(len(labels))):
    raise ValueError('Unexpected recording or vocabulary count')
payload = np.asarray(rows, dtype='<i2').tobytes()
(dest / 'sign-motion/camera-v1.bin').write_bytes(payload)
print(len(rows),len(labels),hashlib.sha256(payload).hexdigest())
