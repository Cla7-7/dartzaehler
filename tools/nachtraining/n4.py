"""Nachtraining 4 (Google Colab): n3s mit allen markierten Darts weitertrainieren, 640 und 960 px.

Wird vom Notebook `nachtraining4.ipynb` aufgerufen und nutzt die Bausteine aus `n3.py`
(Entpacken, offene Daten, Training mit Fortsetzen). Neu gegenüber Nachtraining 3:
- Start mit den Gewichten von tip640-n3s (aus dem Drive-Ordner von Nachtraining 3), kein neues Vortraining.
- Strengere Auswahl der Darts: gemeldete Probleme, vermutlich nicht markierte Bilder (Spitze genau in der
  Bildmitte) und unsichere übertragene Spitzen (zweite Kamera sah selbst ein anderes Feld) fallen weg.
- Zurückgehalten: wie bei n3 (alt, v48) plus die Exporte vom 21.12. 21:52 und 22:15 (v54, Version 54, drei Handys).
  Ein Dart gilt als zurückgehalten, sobald er in einem Prüf-Export vorkommt, auch wenn ein anderer Export ihn enthält.
- Zwei Netzgrößen: 640 (wie heute in der App) und 960 (feiner, ca. 2,3x Rechenzeit).
"""
import glob, json, os, random, shutil, time
import numpy as np
from PIL import Image

import n3
from n3 import log, REPO, BOX

HOLD_GROUPS = {
    'alt': {'dart-training-2026-12-17-22-04', 'dart-training-2026-12-18-16-04'},
    'v48': {'dart-training-2026-12-19-11-01'},
    'v54': {'dart-training-2026-12-21-21-52', 'dart-training-2026-12-21-22-15'},
}
HOLD = set().union(*HOLD_GROUPS.values())
n3.HOLD = HOLD  # Warnung in unpack_exports, wenn ein Prüf-Export fehlt
SIDES = ('zwischen 5 und 20', 'zwischen 13 und 6', 'zwischen 17 und 3', 'zwischen 8 und 11')
SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
CAL_DEG = (-9, 81, 171, 261)  # Kalibrierpunkte wie CALIB_POINTS in vision.js (Double-Außenrand 170 mm)


# ---------------------------------------------------------------- Board-Geometrie (wie vision.js)
def homography(src, dst):
    A, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.append(np.linalg.solve(np.array(A, float), np.array(b, float)), 1).reshape(3, 3)


def to_board(calib, x, y):
    """Videopixel -> Board-Millimeter (y nach oben, 20 oben)."""
    dst = [(170 * np.sin(np.radians(d)), 170 * np.cos(np.radians(d))) for d in CAL_DEG]
    H = homography([(c['x'], c['y']) for c in calib], dst)
    p = H @ np.array([x, y, 1.0])
    return p[0] / p[2], p[1] / p[2]


def segment(bx, by):
    """Segment-Zahl an einem Board-Punkt: 1–20, 25 (Bull/25) oder 0 (daneben)."""
    r = np.hypot(bx, by)
    if r > 170: return 0
    if r <= 15.9: return 25
    return SEGMENTS[int(((np.degrees(np.arctan2(bx, by)) + 369) % 360) // 18) % 20]


def seg_of_label(label):
    """'T20' -> 20, 'D5' -> 5, 'Bull'/'25' -> 25, '–' -> 0, None -> None."""
    if label is None: return None
    s = str(label).rstrip('?')
    if s in ('Bull', '25'): return 25
    if s in ('–', '-', '', '0'): return 0
    s = s.lstrip('DT')
    return int(s) if s.isdigit() else None


# ---------------------------------------------------------------- Auswahl der Darts
def video_point(s, p):
    b = s['box']; f = b['side'] / s['size']
    return b['x'] + p['x'] * f, b['y'] + p['y'] * f


def why_skip(s):
    """Grund, warum ein Beispiel nicht ins Training darf, sonst None."""
    if s.get('note'): return 'Problem gemeldet'
    if not s.get('isDart') or not s.get('tip'): return 'kein Dart'
    if s.get('size') == 900 and s['tip'] == {'x': 450, 'y': 450}: return 'vermutlich nicht markiert'
    if s.get('labelSource') == 'übertragen':
        # Übertragene Spitze ist nur so gut wie die Zuordnung der beiden Kameras. Sicher genug, wenn diese
        # Kamera selbst dasselbe Feld vorgeschlagen hat; sonst (z. B. 5 statt 12) lieber weglassen.
        own = seg_of_label(s.get('guessLabel'))
        if own is None or own != seg_of_label(s.get('label')): return 'übertragen unsicher'
    return None


def items(ex_dir):
    """Markierte Darts aus allen Exporten, jeder nur einmal. Liefert (Darts, Zählung der Auslassungen)."""
    exps = sorted(glob.glob(os.path.join(ex_dir, '*/')))
    data = {os.path.basename(d[:-1]): (d, json.load(open(d + 'labels.json'))['samples']) for d in exps}
    hold_ids = {}
    for g, names in HOLD_GROUPS.items():
        for e in names:
            for s in data.get(e, (None, []))[1]: hold_ids.setdefault(os.path.basename(s['file'])[:-4], g)
    seen = set(); skipped = {}; out_all = []
    for exp, (d, S) in data.items():
        out = []
        for s in sorted(S, key=lambda s: s['time']):
            k = os.path.basename(s['file'])[:-4]
            if k in seen: continue
            seen.add(k)
            why = why_skip(s)
            r = s.get('replay') or {}
            if not why and not (s.get('after') and r.get('crop') and s.get('calib') and os.path.exists(d + s['after'])): why = 'ohne Board-Bild'
            if why: skipped[why] = skipped.get(why, 0) + 1; continue
            tv = video_point(s, s['tip']); c = s['calib']
            D = (np.hypot(c[0]['x'] - c[2]['x'], c[0]['y'] - c[2]['y']) + np.hypot(c[1]['x'] - c[3]['x'], c[1]['y'] - c[3]['y'])) / 2
            vw, vh = s['video']['w'], s['video']['h']
            W = min(max(vw, vh), max(640, 2.2 * D))
            out.append(dict(id=k, exp=exp, after=d + s['after'], crop=r['crop'], scale=r['scale'], tv=tv, time=s['time'], W=W,
                            label=s.get('label'), cam=s.get('cam'), src=s.get('labelSource') or 'markiert', group=hold_ids.get(k)))
        for i, o in enumerate(out):  # frühere Darts derselben Kamera in derselben Aufnahme
            o['others'] = [p['tv'] for p in out[max(0, i - 6):i] if o['time'] - p['time'] < 15000 and p['cam'] == o['cam']][-2:]
        out_all += out
    return out_all, skipped


# ---------------------------------------------------------------- Datensatz in 640 oder 960
def canvas(o, W, cx, cy, net):
    """Netzbild net x net: Fenster Seite W (Videopixel) um (cx, cy), aus dem Bild nach dem Wurf (wie die App)."""
    k = net / W; im = Image.open(o['after']).convert('RGB'); s = o['scale']; cr = o['crop']
    im = im.resize((max(1, round(im.width * k / s)), max(1, round(im.height * k / s))), Image.BILINEAR)
    ox = (cr['x0'] - (cx - W / 2)) * k; oy = (cr['y0'] - (cy - W / 2)) * k
    c = Image.new('RGB', (net, net), (114, 114, 114)); c.paste(im, (round(ox), round(oy)))
    return c, (lambda p: ((p[0] - (cx - W / 2)) * k, (p[1] - (cy - W / 2)) * k))


def session(path, threads=0):
    return n3.session(path, threads)


def net_size(sess):
    return sess.get_inputs()[0].shape[2]


def infer(sess, c):
    o = sess.run(None, {'images': np.asarray(c, np.float32).transpose(2, 0, 1)[None] / 255})[0][0]
    return o[:, o[4] >= 0.25]


def build_fabian(ex_dir, ds, net=640, reps=3, seed=1):
    """YOLO-Datensatz. Prüf-Darts (HOLD + fester Testsatz) landen in val und in meta.json.
    Zusatz-Spitzen (andere steckende Darts) findet tip640-n3s, wie bei n3 das alte Netz."""
    random.seed(seed)
    test = json.load(open(os.path.join(REPO, 'docs', 'testsatz.json')))
    testids = {i for v in test['exporte'].values() for i in v}
    helper = session(os.path.join(REPO, 'models', 'tip640-n3s.onnx'))
    for sp in ('train', 'val'):
        os.makedirs(f'{ds}/images/{sp}', exist_ok=True); os.makedirs(f'{ds}/labels/{sp}', exist_ok=True)
    darts, skipped = items(ex_dir)
    meta = []; nt = nv = npseudo = 0; src = {}
    for o in darts:
        if o['id'] in testids and not o['group']: o['group'] = 'alt'
        hold = bool(o['group'])
        meta.append({k: o[k] for k in ('id', 'exp', 'after', 'crop', 'scale', 'tv', 'W', 'others', 'label', 'cam', 'src', 'group')} | {'hold': hold})
        if hold: nv += 1; sp = 'val'; rr = [(1.0, 0, 0)]
        else:
            nt += 1; sp = 'train'; src[o['src']] = src.get(o['src'], 0) + 1
            rr = [(random.uniform(0.75, 1.3), random.uniform(-0.25, 0.25), random.uniform(-0.25, 0.25)) for _ in range(reps)]
        for j, (f, dx, dy) in enumerate(rr):
            W = o['W'] * f; cx = o['tv'][0] + dx * W; cy = o['tv'][1] + dy * W
            gold_v = [o['tv']] + list(o['others'])
            c, to = canvas(o, W, cx, cy, net)
            pts = [to(p) for p in gold_v]
            c6, to6 = canvas(o, W, cx, cy, 640) if net != 640 else (c, to)
            g6 = [to6(p) for p in gold_v]; p6 = list(g6)
            cand = infer(helper, c6)
            for x, y, w, h, sc in cand.T[np.argsort(-cand[4])]:
                if sc < 0.5: break
                if all(np.hypot(x - px, y - py) > (40 if i == 0 else 15) for i, (px, py) in enumerate(g6)) and all(np.hypot(x - px, y - py) > 10 for px, py in p6):
                    p6.append((x, y)); pts.append((x * net / 640, y * net / 640)); npseudo += 1
            name = f"{o['id']}_{j}"; c.save(f'{ds}/images/{sp}/{name}.jpg', quality=92)
            bw = BOX * net / 640
            with open(f'{ds}/labels/{sp}/{name}.txt', 'w') as fh:
                for x, y in pts:
                    if 0 <= x < net and 0 <= y < net: fh.write(f'0 {x / net:.5f} {y / net:.5f} {bw / net:.5f} {bw / net:.5f}\n')
    json.dump(meta, open(f'{ds}/meta.json', 'w'))
    groups = {g: sum(m['group'] == g for m in meta) for g in HOLD_GROUPS}
    log(f'Fabian ({net} px): {nt} Darts zum Training ({nt * reps} Bilder, {src}), {nv} zurückgehalten {groups}, {npseudo} Zusatz-Spitzen')
    log('weggelassen:', skipped)
    return nt, nv


def check(ex_dir):
    """Nur zählen, ohne Bilder zu bauen (Schritt 3 im Notebook zeigt es vor dem Training an)."""
    darts, skipped = items(ex_dir)
    tr = [d for d in darts if not d['group']]
    src = {}
    for d in tr: src[d['src']] = src.get(d['src'], 0) + 1
    log(f'{len(tr)} Darts fürs Training {src}, zurückgehalten',
        {g: sum(d['group'] == g for d in darts) for g in HOLD_GROUPS}, '| weggelassen:', skipped)
    return darts, skipped


# ---------------------------------------------------------------- Training, Export, Messen
def train(init, data, epochs, project, name, net=640, **kw):
    """Wie n3.train, aber mit wählbarer Netzgröße."""
    old = n3.NET; n3.NET = net
    try: return n3.train(init, data, epochs, project, name, **kw)
    finally: n3.NET = old


def export(pt, dst, net=640):
    from ultralytics import YOLO
    if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(pt): return dst
    p = YOLO(pt).export(format='onnx', imgsz=net, opset=18, simplify=True, dynamic=False)
    shutil.copy(p, dst)
    return dst


def evaluate(path, meta):
    """Wie n3.evaluate (Fenster 6 % verschoben, Spitze ≤ 15 Videopixel ≈ 7 mm), je Prüfgruppe, in der Größe des Netzes."""
    sess = session(path); net = net_size(sess); random.seed(7)
    res = {g: [0, 0, 0] for g in HOLD_GROUPS}; sure = {g: [] for g in HOLD_GROUPS}
    for m in meta:
        if not m['hold']: continue
        W = m['W']; a = random.uniform(0, 6.28); r = 0.06 * W
        c, to = canvas(m, W, m['tv'][0] + r * np.cos(a), m['tv'][1] + r * np.sin(a), net); k = net / W
        o = infer(sess, c); tx, ty = to(m['tv']); oth = [to(p) for p in m['others']]
        R = res[m['group']]; R[2] += 1
        if o.shape[1]:
            d = np.hypot(o[0] - tx, o[1] - ty) / k
            R[0] += int(d.min() <= 15)
            ok = [i for i in range(o.shape[1]) if d[i] <= 150 and all(np.hypot(o[0, i] - px, o[1, i] - py) / k > 15 for px, py in oth)]
            if ok:
                i = max(ok, key=lambda i: o[4, i]); R[1] += int(d[i] <= 15); sure[m['group']].append((float(o[4, i]), bool(d[i] <= 15)))
    th = {}
    for t in (0.25, 0.35, 0.45, 0.6):
        S = np.array([x for v in sure.values() for x in v] or np.zeros((0, 2)))
        th[t] = [int((S[:, 0] >= t).sum()), int(S[S[:, 0] >= t, 1].sum())] if len(S) else [0, 0]
    return {'nah': {g: v[0] for g, v in res.items()}, 'beste': {g: v[1] for g, v in res.items()},
            'anzahl': {g: v[2] for g, v in res.items()}, 'sicher': th, 'net': net}


def speed(path, runs=20):
    """ms pro Bild mit 1 und 4 CPU-Threads (iPhone seit Version 53: bis zu 4 Kerne)."""
    out = {}
    for t in (1, 4):
        s = session(path, threads=t); n = net_size(s); x = np.random.rand(1, 3, n, n).astype(np.float32)
        for _ in range(3): s.run(None, {'images': x})
        t0 = time.perf_counter()
        for _ in range(runs): s.run(None, {'images': x})
        out[t] = (time.perf_counter() - t0) / runs * 1000
    return out


def report(results, out):
    base = results.get('tip640-n3s')
    g = list(HOLD_GROUPS)
    lines = ['Nachtraining 4 – Ergebnis', '',
             'Spitze richtig (≤ 7 mm), beste Spitze je Dart. alt = Prüfsatz von n2, v48 = Export 19.12. 11:01,',
             'v54 = Exporte 21.12. 21:52 + 22:15 (wichtigster Vergleich: aktuelle Aufstellung, drei Handys).',
             'ms = Rechenzeit pro Bild mit 1 / 4 CPU-Threads; Faktor = wie viel langsamer als tip640-n3s (4 Threads).', '']
    lines.append(f'{"Netz":<16}' + ''.join(f'{x:>10}' for x in g) + f'{"zusammen":>11}{"ms 1/4":>12}{"Faktor":>8}{"MB":>6}')
    for n, r in results.items():
        e = r['eval']; a = e['anzahl']; b = e['beste']
        tot = f"{sum(b.values())}/{sum(a.values())}"
        f = r['ms'][4] / base['ms'][4] if base else 1
        lines.append(f'{n:<16}' + ''.join(f"{b[x]:>5}/{a[x]:<4}" for x in g) + f"{tot:>11}{r['ms'][1]:>6.0f}/{r['ms'][4]:<5.0f}{f:>8.1f}{r['mb']:>6.1f}")
    lines += ['', 'Sichere Spitzen (Netz-Sicherheit ≥ Schwelle: gewählt / davon richtig), alle Prüf-Darts:']
    for n, r in results.items():
        lines.append(f'{n:<16}' + '  '.join(f'{t}: {v[0]}/{v[1]}' for t, v in r['eval']['sicher'].items()))
    txt = '\n'.join(lines)
    open(os.path.join(out, 'kennzahlen.txt'), 'w').write(txt + '\n')
    json.dump(results, open(os.path.join(out, 'kennzahlen.json'), 'w'), indent=1, default=str)
    print(txt)
    return txt
