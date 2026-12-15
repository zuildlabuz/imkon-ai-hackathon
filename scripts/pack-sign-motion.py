"""Rebuild the local playback dictionary from the MIT Uzbek Sign Language AI release."""
import argparse
import json
import re
import shutil
from pathlib import Path

import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path, help="sayfullo1994sm-byte/uzbek-sign-language-ai at 2fec946")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
out = root / "public/vision/sign-motion"
out.mkdir(parents=True, exist_ok=True)
metadata = json.loads((args.source / "labels_map.json").read_text())
index = {}
part = bytearray()
chunk = 0
for item in metadata.values():
    word = re.sub(r"\s*\(\d+\)$", "", item["word"]).strip()
    if word in index:
        continue
    path = args.source / "dataset_npy" / item["category"] / item["npy_file"]
    if not path.is_file():
        continue
    seq = np.load(path, allow_pickle=False)
    if seq.ndim != 2 or seq.shape[1] != 300 or len(seq) < 3 or not np.isfinite(seq).all():
        raise ValueError(word)
    # Keep the full gesture duration. The stored upper-body, finger and face points
    # are relative to shoulder width. Delta encoding improves static-asset compression.
    pose = seq[:, :132].reshape(-1,33,4)[:,[0,11,12,13,14,15,16,23,24],:3]
    joint = np.concatenate([pose,seq[:,132:].reshape(-1,56,3)],axis=1)
    frames = min(len(seq), max(12, round(len(seq)/2)))
    frames = min(frames, 120)
    sampled = joint[np.linspace(0,len(seq)-1,frames).round().astype(int)]
    points = np.clip(np.round(sampled*1024),-32767,32767).astype('<i2')
    points[1:] = np.diff(points,axis=0)
    if len(part) > 480_000:
        (out / f"{chunk}.bin").write_bytes(part)
        part.clear()
        chunk += 1
    index[word] = [chunk,len(part)//2,frames,round(len(seq)/25,2)]
    part.extend(points.tobytes())
(out / f"{chunk}.bin").write_bytes(part)
(out / "index.json").write_text(json.dumps(index,ensure_ascii=False,separators=(",",":")))
shutil.copyfile(args.source / "LICENSE",out / "LICENSE.txt")
print(len(index),"entries in",chunk+1,"motion packs")

# Use the project's existing UzSLR demonstrations for words absent from the motion pack.
import subprocess
import imageio_ffmpeg

clips = out / "uzslr"
clips.mkdir(exist_ok=True)
keys = {word.casefold().replace("‘","'").replace("’","'") for word in index}
for gif in (root / "public/vision/uzsl-examples").glob("*.gif"):
    if gif.stem.replace("_"," ").casefold() in keys:
        continue
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-y",
                    "-ignore_loop","1","-i", str(gif), "-an","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2",
                    "-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart",str(clips/(gif.stem+".mp4"))], check=True)
