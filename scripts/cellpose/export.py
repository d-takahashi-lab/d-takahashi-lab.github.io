# Converts the Cellpose 3 "cyto3" model to ONNX for Cell Shape Analyzer (site-public/cellpose/cyto3.onnx).
# Environment used: Python 3.11 (arm64), cellpose==3.1.1.1, torch, onnx, onnxruntime, onnxscript.
#   python scripts/cellpose/export.py
# The weights are not changed. The style vector of the network is computed with a mean instead of
# avg_pool2d with a kernel the size of the image (same result; ONNX cannot export that kernel).
# Input x: n × 2 × 224 × 224 (normalised image, second channel zero); output y: n × 3 × 224 × 224
# (Y flow, X flow, cell probability). Checked against PyTorch: largest difference about 2e-5.
import torch, numpy as np, onnxruntime as ort
from cellpose import models, resnet_torch

def style_fwd(self, x0):
    style = x0.mean(dim=(2, 3))
    return style / torch.sum(style**2, axis=1, keepdim=True)**.5
resnet_torch.make_style.forward = style_fwd

net = models.CellposeModel(model_type='cyto3', gpu=False).net.eval()
class Wrap(torch.nn.Module):
    def __init__(s, n): super().__init__(); s.n = n
    def forward(s, x): return s.n(x)[0]
w = Wrap(net).eval()

out = 'site-public/cellpose/cyto3.onnx'
x = torch.randn(2, 2, 224, 224)
torch.onnx.export(w, x, out, input_names=['x'], output_names=['y'],
                  dynamic_axes={'x': {0: 'n', 2: 'h', 3: 'w'}, 'y': {0: 'n', 2: 'h', 3: 'w'}},
                  opset_version=17, dynamo=False)
with torch.no_grad(): ref = w(x).numpy()
got = ort.InferenceSession(out).run(None, {'x': x.numpy()})[0]
print('max abs difference from PyTorch:', float(np.abs(ref - got).max()))
