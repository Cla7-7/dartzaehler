import sys, torch, torch.nn as nn
_o = nn.BatchNorm2d.train
nn.BatchNorm2d.train = lambda self, mode=True: _o(self, False)  # BN bleibt Identität (gefaltete Gewichte)
from ultralytics import YOLO
name, ep = sys.argv[1], int(sys.argv[2])
m = YOLO('/tmp/ft/base.pt')
m.train(data='/tmp/ds/data.yaml', epochs=ep, imgsz=640, batch=16, workers=4, device='cpu', optimizer='AdamW', lr0=float(sys.argv[3]) if len(sys.argv)>3 else 5e-4,
        warmup_epochs=1, mosaic=0, scale=0.2, translate=0.05, fliplr=0.5, degrees=0, hsv_v=0.3, amp=False, plots=False,
        project='/tmp/ft/runs', name=name, exist_ok=True, patience=100, val=True, cos_lr=True)
