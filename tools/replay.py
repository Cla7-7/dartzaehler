"""Erkennung an exportierten Trainingsdaten nachrechnen.

Aufruf: python3 tools/replay.py <entpackter-export-ordner> ['{"threshold": 24, ...}'] [--since=ZEIT]
--since=ZEIT rechnet nur Würfe nach ZEIT (ms, siehe „Ausgewertete Exporte“ in STAND.md).
Braucht Pillow und Node. Für jeden Wurf mit Vorher/Nachher-Bild wird die
Erkennung (vision.js) neu ausgeführt und mit der markierten Spitze verglichen.
"""
import json, os, subprocess, sys, tempfile
from PIL import Image

args = [a for a in sys.argv[1:] if not a.startswith('--since=')]
since = max([int(a[8:]) for a in sys.argv[1:] if a.startswith('--since=')] or [0])
folder = args[0]
opts = args[1] if len(args) > 1 else '{}'
labels = json.load(open(os.path.join(folder, 'labels.json')))
jobs = []
tmp = tempfile.mkdtemp()
for i, s in enumerate(labels['samples']):
    if not s.get('replay') or not s.get('before') or s.get('time', 0) <= since:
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
