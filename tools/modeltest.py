"""Spitzen-Netz am festen Testsatz messen (für den Verlauf über Modellversionen).

Aufruf: python3 tools/modeltest.py <ordner-mit-entpackten-exporten> [models/tip640.onnx]
Braucht numpy, Pillow, onnxruntime. Liest docs/testsatz.json (welche Würfe),
sucht die Bilder in den entpackten Exporten (Unterordner je Export) und zählt,
wie oft das Netz die markierte Spitze trifft (Abstand bis 15 Videopixel, ca. 7 mm).
Ergebnis als eine Zeile für docs/modelltests.csv.
"""
import json, os, sys
import numpy as np
import onnxruntime as ort
from PIL import Image

NET, VIDEO_WIN, HIT, MIN_SCORE = 640, 960, 15, 0.25  # wie tipnet.js (640 Netz = 960 Videopixel)
root = sys.argv[1]
model = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'models', 'tip640.onnx')
here = os.path.dirname(os.path.abspath(__file__))
testset = json.load(open(os.path.join(here, '..', 'docs', 'testsatz.json')))
sess = ort.InferenceSession(model, providers=['CPUExecutionProvider'])

hits = n = 0
dists = []
for exp, ids in testset['exporte'].items():
    folder = os.path.join(root, exp)
    samples = {os.path.basename(s['file'])[:-4]: s for s in json.load(open(os.path.join(folder, 'labels.json')))['samples']}
    for sid in ids:
        s = samples[sid]
        img = Image.open(os.path.join(folder, s['file'])).convert('RGB')
        vid_per_img = s['box']['side'] / s['size']
        k = NET / VIDEO_WIN * vid_per_img  # Bildpixel -> Netzpixel
        im = img.resize((round(img.width * k), round(img.height * k)))
        canvas = Image.new('RGB', (NET, NET), (114, 114, 114))
        ox, oy = (NET - im.width) // 2, (NET - im.height) // 2  # Bildmitte = Netzmitte
        canvas.paste(im, (ox, oy))
        x = np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255
        out = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]  # 5 x n
        cand = out[:, out[4] >= MIN_SCORE]
        tx, ty = ox + s['tip']['x'] * k, oy + s['tip']['y'] * k
        n += 1
        if cand.shape[1]:
            d = np.hypot(cand[0] - tx, cand[1] - ty).min() / NET * VIDEO_WIN  # in Videopixeln
            dists.append(float(d))
            hits += d <= HIT
name = os.path.basename(model)
print(f'{name}: Spitze getroffen {hits}/{n}, mittlerer Abstand {np.mean(dists) if dists else 0:.1f} Videopixel')
print(f'CSV: DATUM,{name},{testset["version"]},{hits},{n},{np.mean(dists) if dists else 0:.1f}')
