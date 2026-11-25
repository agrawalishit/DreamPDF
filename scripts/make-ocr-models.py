# Makes the OCR models in apps/desktop/ocr-models from PaddlePaddle's PP-OCRv6 ones. Needed only
# when a model is replaced. Accuracy on English is unchanged by either step (docs/ocr.md):
#
# - A recognition model's alphabet (18,708 characters, mostly Chinese) is cut down to Latin,
#   Greek, maths and symbols: smaller, a little faster, and it can't imagine Chinese in a drawing.
# - Weights are stored in half precision (the engine turns them back when it loads them), which
#   halves the download and the app.
#
#   pip install onnx pyyaml
#   python scripts/make-ocr-models.py <folder with inference.onnx + inference.yml> <name>
#
# <name> is find-small, find-tiny, read-small or read-tiny. Writes ocr-models/<name>.onnx and, for
# a reading model, <name>.txt (one character per line, in order).
# Models: https://huggingface.co/PaddlePaddle (Apache 2.0).
import os
import sys

import numpy as np
import onnx
import yaml
from onnx import TensorProto, helper, numpy_helper

src, name = sys.argv[1:3]
out = os.path.join(os.path.dirname(__file__), '..', 'apps', 'desktop', 'ocr-models', name)

SYMBOLS = set(
    '←→↑↓↔⇒⇔⇐∂∆∇∈∉∋∏∑−∓√∛∝∞∟∠∥∧∨∩∪∫∬∮∴∵∼≈≅≠≡≤≥≪≫⊂⊃⊆⊇⊕⊗⊥⋅⌈⌉⌊⌋'
    '①②③④⑤⑥⑦⑧⑨⑩⑪⑫■□▪▲△▶►▼▽◆◇○●★☆✓✔✗✘✕Ω℃℉™'
)


def keep(c):
    o = ord(c) if len(c) == 1 else 0
    return (
        0x20 < o < 0x7F  # ASCII
        or 0xA1 <= o <= 0x17F  # accented Latin
        or 0x391 <= o <= 0x3C9  # Greek
        or 0x2010 <= o <= 0x2044  # punctuation
        or 0x2070 <= o <= 0x209C  # superscripts and subscripts
        or 0x20A0 <= o <= 0x20BF  # currency
        or c in SYMBOLS
    )


def cut_alphabet(model):
    with open(os.path.join(src, 'inference.yml'), encoding='utf-8') as f:
        chars = [str(c) for c in yaml.safe_load(f)['PostProcess']['character_dict']]
    kept = [i for i, c in enumerate(chars) if keep(c)]
    # Classes: 0 is "nothing", then the characters, then a space.
    classes = len(chars) + 2
    columns = [0] + [i + 1 for i in kept] + [classes - 1]
    changed = 0
    for k, init in enumerate(model.graph.initializer):
        if init.dims and init.dims[-1] == classes:
            weights = numpy_helper.to_array(init)[..., columns].copy()
            model.graph.initializer[k].CopyFrom(numpy_helper.from_array(weights, init.name))
            changed += 1
    assert changed == 2, 'expected the last layer to be one matrix and one bias'
    del model.graph.value_info[:]
    model.graph.output[0].type.tensor_type.shape.dim[-1].dim_value = len(columns)
    with open(out + '.txt', 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(chars[i] for i in kept))
    print(len(kept), 'characters')


def halve(model):
    casts = []
    for init in list(model.graph.initializer):
        weights = numpy_helper.to_array(init)
        if weights.dtype != np.float32 or weights.size <= 64:
            continue
        model.graph.initializer.remove(init)
        model.graph.initializer.append(numpy_helper.from_array(weights.astype(np.float16), init.name + '_half'))
        casts.append(helper.make_node('Cast', [init.name + '_half'], [init.name], to=TensorProto.FLOAT))
    for k, node in enumerate(casts):
        model.graph.node.insert(k, node)


model = onnx.load(os.path.join(src, 'inference.onnx'))
if name.startswith('read'):
    cut_alphabet(model)
halve(model)
onnx.checker.check_model(model)
onnx.save(model, out + '.onnx')
print(os.path.getsize(out + '.onnx'), 'bytes')
