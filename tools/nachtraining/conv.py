import os, onnx, torch, numpy as np, onnxruntime as ort
from onnx import numpy_helper
from ultralytics import YOLO
m = onnx.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models', 'tip640.onnx'))
init = {i.name: numpy_helper.to_array(i) for i in m.graph.initializer}
# nc=1
from ultralytics.nn.tasks import DetectionModel
net = DetectionModel('yolo11n.yaml', nc=1, verbose=False)
mods = dict(net.named_modules())
done = 0
def fix(p):
    t = p.split('.')
    changed = True
    while '.'.join(t) not in mods and changed:
        changed = False
        for L in (3, 2, 1):
            for i in range(len(t) - 2 * L + 1):
                if t[i:i+L] == t[i+L:i+2*L]:
                    t = t[:i+L] + t[i+2*L:]; changed = True; break
            if changed: break
    return '.'.join(t)
for n in m.graph.node:
    if n.op_type != 'Conv': continue
    path = n.name.strip('/').rsplit('/', 1)[0].replace('/', '.')  # model.2.cv1.conv
    W = torch.tensor(init[n.input[1]]); B = torch.tensor(init[n.input[2]]) if len(n.input) > 2 else None
    path = fix(path)
    conv = mods[path]
    assert conv.weight.shape == W.shape, (path, conv.weight.shape, W.shape)
    conv.weight.data.copy_(W)
    parent = mods.get(path.rsplit('.', 1)[0])
    bn = getattr(parent, 'bn', None) if path.endswith('.conv') else None
    if bn is not None:
        bn.weight.data.fill_(1); bn.bias.data.copy_(B); bn.running_mean.zero_(); bn.running_var.fill_(1 - bn.eps)
    elif B is not None:
        conv.bias.data.copy_(B)
    done += 1
print('convs', done)
net.eval()
x = np.random.rand(1, 3, 640, 640).astype(np.float32)
ref = ort.InferenceSession(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models', 'tip640.onnx')).run(None, {'images': x})[0]
with torch.no_grad(): out = net(torch.tensor(x))[0].numpy()
print(ref.shape, out.shape, np.abs(ref - out).max(), np.abs(ref).max())
net.yaml['nc']=1; torch.save({'model': net, 'train_args': {}, 'epoch': -1}, 'base.pt')
