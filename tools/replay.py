"""Erkennung an exportierten Trainingsdaten nachrechnen.

Aufruf: python3 tools/replay.py <entpackter-export-ordner> ['{"threshold": 24, ...}']
Braucht Pillow und Node. Für jeden Wurf mit Vorher/Nachher-Bild wird die
Erkennung (vision.js) neu ausgeführt und mit der markierten Spitze verglichen.
"""
import json, os, subprocess, sys, tempfile
from PIL import Image

folder = sys.argv[1]
opts = sys.argv[2] if len(sys.argv) > 2 else '{}'
labels = json.load(open(os.path.join(folder, 'labels.json')))
jobs = []
tmp = tempfile.mkdtemp()
for i, s in enumerate(labels['samples']):
    if not s.get('replay') or not s.get('before'):
        continue
    raw = []
    for key in ('before', 'after'):
        im = Image.open(os.path.join(folder, s[key])).convert('RGBA')
        path = os.path.join(tmp, f'{i}-{key}.rgba')
        open(path, 'wb').write(im.tobytes())
        raw.append(path)
    jobs.append({'sample': s, 'before': raw[0], 'after': raw[1]})
job_file = os.path.join(tmp, 'jobs.json')
json.dump(jobs, open(job_file, 'w'))
here = os.path.dirname(os.path.abspath(__file__))
subprocess.run(['node', os.path.join(here, 'replay.mjs'), job_file, opts], check=True)
