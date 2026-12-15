"""Export the pinned, MIT-licensed Uzbek Sign Language AI checkpoint for ORT Web."""
import argparse
import json
from pathlib import Path
import sys

import onnx
import torch

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path, help="sayfullo1994sm-byte/uzbek-sign-language-ai at 2fec946")
args = parser.parse_args()
sys.path.insert(0, str(args.source.resolve()))
from test_model import SignConvBiGRU

out = Path(__file__).resolve().parents[1] / "public/vision"
checkpoint = torch.load(args.source / "models/sign_model.pth", map_location="cpu", weights_only=True)
model = SignConvBiGRU(checkpoint["model_input_dim"], checkpoint["hidden_dim"], checkpoint["num_classes"]).eval()
model.load_state_dict(checkpoint["model_state"])
torch.set_num_threads(2)
example = torch.zeros(1, checkpoint["seq_length"], checkpoint["model_input_dim"])
with torch.no_grad():
    torch.onnx.export(model, example, str(out / "uzsl-bigru.onnx"), opset_version=17,
                      input_names=["body"], output_names=["logits"])
onnx.checker.check_model(str(out / "uzsl-bigru.onnx"))
labels = checkpoint["classes"]
ordered = [(labels.get(i) or labels[str(i)])["word"] for i in range(checkpoint["num_classes"])]
(out / "uzsl-bigru-labels.json").write_text(json.dumps(ordered,ensure_ascii=False))
print(f"Exported {len(ordered)} classes")
