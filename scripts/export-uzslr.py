"""Export pinned UzSLR weights to ONNX; save independent PyTorch parity fixtures.

Uses downloaded sources in .uzslr-build, never fetches the Imkon GitHub repository.
Python dependencies: torch==2.8.0, numpy<2.1, onnx==1.19.0.
"""
from pathlib import Path
import sys, json, hashlib
import numpy as np
import torch
import onnx

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / '.uzslr-build'
sys.path.insert(0, str(BUILD))
from model import SignLanguageModel
from preprocess import Preprocess, POINT_LANDMARKS

torch.manual_seed(197)
torch.set_num_threads(2)
model = SignLanguageModel().eval()
model.load_state_dict(torch.load(BUILD / 'best_model.pth', map_location='cpu', weights_only=True))
preprocess = Preprocess().eval()
destination = ROOT / 'public/vision/uzslr-50.onnx'
destination.parent.mkdir(parents=True, exist_ok=True)
x = torch.randn(1, 32, 708)
with torch.no_grad():
    torch.onnx.export(model, (x,), str(destination), input_names=['landmarks'],
                      output_names=['logits'], opset_version=17, dynamo=False)
onnx.checker.check_model(onnx.load(destination))

fixtures=[]
for seed in [197, 421, 983]:
    rng=np.random.default_rng(seed)
    frames=rng.uniform(.15,.85,(32,543,3)).astype(np.float32)
    # Include absent left-hand frames: training represents missing points as zeros.
    frames[0:4,522:543]=0
    with torch.no_grad():
        processed=preprocess(torch.from_numpy(frames))
        logits=model(processed.unsqueeze(0),torch.ones(1,32,dtype=torch.bool))
    fixtures.append({'selected':frames[:,POINT_LANDMARKS,:2].reshape(32,-1).tolist(),
                     'processed':processed.reshape(-1).tolist(), 'logits':logits[0].tolist()})
(BUILD/'parity.json').write_text(json.dumps(fixtures))
source=json.loads((BUILD/'source.json').read_text())
source.update({'name':'UzSLR isolated dynamic Uzbek signs','classes':50,'frames':32,
               'channels':708,'onnx_sha256':hashlib.sha256(destination.read_bytes()).hexdigest(),
               'weights_sha256':hashlib.sha256((BUILD/'best_model.pth').read_bytes()).hexdigest(),
               'license':'MIT (author Hugging Face Space metadata)',
               'limitations':'50 isolated signs; no unknown class; not continuous sign language translation'})
(destination.parent/'uzslr-source.json').write_text(json.dumps(source,indent=2))
print(json.dumps({'onnx_bytes':destination.stat().st_size,'sha256':source['onnx_sha256'],'parity_fixtures':len(fixtures)}))
