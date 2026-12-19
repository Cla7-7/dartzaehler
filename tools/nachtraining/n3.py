"""Nachtraining 3 (Google Colab): Vortraining auf offenen Dart-Daten, dann Feintuning mit Fabians Exporten.

Wird vom Notebook `nachtraining3.ipynb` Schritt für Schritt aufgerufen. Alle Zwischenstände liegen in
OUT (Google Drive), damit ein Abbruch von Colab einfach mit „Alle ausführen“ fortgesetzt werden kann.

Netze: YOLO11n und YOLO11s, beide mit 640er Eingang wie in der App (die App liest das Fenster
2,2 x Board-Durchmesser auf 640 px). n ist so schnell wie tip640-n2, s ist genauer, aber ca. 3x langsamer.
Gemessen wird wie in evalh.py (Spitze ≤ 15 Videopixel ≈ 7 mm, App-Maßstab) und die Rechenzeit pro Bild
mit einem CPU-Thread (wie Safari auf dem iPhone, numThreads = 1), immer im Vergleich zu tip640-n2.
"""
import glob, io, json, os, random, re, shutil, time, urllib.request, zipfile
import numpy as np
from PIL import Image

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
NET = 640
BOX = 10  # Kasten um die Spitze in Netzpixeln
# Zurückgehalten (nie trainiert): dieselben wie bei n2 + ein Export mit Version 48 (n2 hat ihn nie gesehen).
HOLD_ALT = {'dart-training-2026-12-17-22-04', 'dart-training-2026-12-18-16-04'}
HOLD_V48 = {'dart-training-2026-12-19-11-01'}
HOLD = HOLD_ALT | HOLD_V48
HF = 'https://huggingface.co/datasets/Bayernator/scorelens-rf10-quellen/resolve/main/'
# Offene Datensätze (CC BY 4.0). Typ: ('kp', i) = Keypoint i ist die Spitze, ('box', k) = Klasse k ist die Spitze.
# Nicht dabei: dartdetection-vfgjd (Fremd-Prüfsatz von ScoreLens), mydartboard (Treffer frontal, unklar),
# maxtest/dartpose (überwiegend künstliche Darts auf Rauschen).
RF10 = {
    'darts-yolo__dart_final__v1': ('kp', 0),
    'darts-yolo__static_tip__v6': ('kp', 0),
    'darts-yolo__dart_einschlagpunkt-gghqm__v2': ('kp', 0),
    'dartpg__autodarts_only_tip-8cfyh__v2': ('kp', 0),
    'jonas-workspace-lm7ia__dart-pose-v6-ovihb__v1': ('kp', 1),  # Punkt 0 = Flight, 1 = Spitze (an Bildern geprüft)
    'aidartboard-dataset__darts-again-enx2d__v2': ('box', 0),
    'aidartboard-dataset__dartss-pwjyf__v3': ('box', 0),
    'cosc428-fl0r5__dartdetection-043ip__v20': ('box', 2),  # DartApex
}
EXP_RE = re.compile(r'dart-training-\d{4}-\d\d-\d\d-\d\d-\d\d')


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---------------------------------------------------------------- Fabians Exporte
def unpack_exports(src, ex_dir, skip=()):
    """Alle Export-ZIPs unter src (auch Unterordner wie „ausgewertet“) nach ex_dir/<export>/ entpacken."""
    os.makedirs(ex_dir, exist_ok=True)
    zips = [z for z in glob.glob(os.path.join(src, '**', '*.zip'), recursive=True)
            if not any(os.path.abspath(z).startswith(os.path.abspath(s)) for s in skip)]
    n = 0
    for z in sorted(zips):
        m = EXP_RE.search(os.path.basename(z))
        if not m: continue
        d = os.path.join(ex_dir, m.group(0))
        if os.path.exists(os.path.join(d, 'labels.json')): continue
        with zipfile.ZipFile(z) as f:
            if 'labels.json' not in f.namelist(): continue
            f.extractall(d)
        n += 1
    exps = sorted(os.path.basename(p[:-1]) for p in glob.glob(os.path.join(ex_dir, '*/')))
    log(f'{len(zips)} ZIPs gefunden, {n} neu entpackt, {len(exps)} Exporte')
    missing = [h for h in HOLD if h not in exps]
    if missing: log('Achtung, Prüf-Exporte fehlen:', ', '.join(missing))
    return exps


def items(ex_dir):
    """Markierte Darts (ohne gemeldete Probleme), jeder Dart nur einmal (alte Exporte sind kumulativ)."""
    seen = set()
    for d in sorted(glob.glob(os.path.join(ex_dir, '*/'))):
        exp = os.path.basename(d[:-1])
        S = sorted(json.load(open(d + 'labels.json'))['samples'], key=lambda s: s['time'])
        out = []
        for s in S:
            k = os.path.basename(s['file'])[:-4]
            if k in seen or not s.get('tip') or not s.get('isDart') or s.get('note'): continue
            seen.add(k); r = s.get('replay') or {}
            if not (s.get('after') and r.get('crop') and os.path.exists(d + s['after'])): continue
            b = s['box']; f = b['side'] / s['size']
            tv = (b['x'] + s['tip']['x'] * f, b['y'] + s['tip']['y'] * f)
            c = s['calib']
            D = (np.hypot(c[0]['x'] - c[2]['x'], c[0]['y'] - c[2]['y']) + np.hypot(c[1]['x'] - c[3]['x'], c[1]['y'] - c[3]['y'])) / 2
            vw, vh = s['video']['w'], s['video']['h']
            W = min(max(vw, vh), max(NET, 2.2 * D))
            out.append(dict(id=k, exp=exp, after=d + s['after'], crop=r['crop'], scale=r['scale'], tv=tv,
                            time=s['time'], W=W, label=s.get('label'), cam=s.get('cam')))
        for i, o in enumerate(out):
            o['others'] = [p['tv'] for p in out[max(0, i - 2):i] if o['time'] - p['time'] < 15000]
        yield from out


def canvas(o, W, cx, cy):
    """640er Netzbild: Fenster Seite W (Videopixel) um (cx, cy), aus dem Bild nach dem Wurf (wie die App)."""
    k = NET / W; im = Image.open(o['after']).convert('RGB'); s = o['scale']; cr = o['crop']
    im = im.resize((max(1, round(im.width * k / s)), max(1, round(im.height * k / s))))
    ox = (cr['x0'] - (cx - W / 2)) * k; oy = (cr['y0'] - (cy - W / 2)) * k
    c = Image.new('RGB', (NET, NET), (114, 114, 114)); c.paste(im, (round(ox), round(oy)))
    return c, (lambda p: ((p[0] - (cx - W / 2)) * k, (p[1] - (cy - W / 2)) * k))


def session(path, threads=0):
    import onnxruntime as ort
    o = ort.SessionOptions()
    if threads: o.intra_op_num_threads = threads; o.inter_op_num_threads = 1
    return ort.InferenceSession(path, o, providers=['CPUExecutionProvider'])


def infer(sess, c):
    o = sess.run(None, {'images': np.asarray(c, np.float32).transpose(2, 0, 1)[None] / 255})[0][0]
    return o[:, o[4] >= 0.25]


def build_fabian(ex_dir, ds, reps=3, seed=1):
    """YOLO-Datensatz aus Fabians Darts. Prüf-Darts (HOLD + fester Testsatz) landen in val und in meta.json."""
    random.seed(seed)
    test = json.load(open(os.path.join(REPO, 'docs', 'testsatz.json')))
    testids = {i for v in test['exporte'].values() for i in v}
    old = session(os.path.join(REPO, 'models', 'tip640.onnx'))  # sichere Funde = andere Darts im Bild (wie n1/n2)
    for sp in ('train', 'val'):
        os.makedirs(f'{ds}/images/{sp}', exist_ok=True); os.makedirs(f'{ds}/labels/{sp}', exist_ok=True)
    meta = []; nt = nv = npseudo = 0
    for o in items(ex_dir):
        hold = o['exp'] in HOLD or o['id'] in testids
        group = 'v48' if o['exp'] in HOLD_V48 else ('alt' if hold else None)
        meta.append({k: o[k] for k in ('id', 'exp', 'after', 'crop', 'scale', 'tv', 'W', 'others', 'label', 'cam')} | {'hold': hold, 'group': group})
        if hold: nv += 1; sp = 'val'; rr = [(1.0, 0, 0)]
        else: nt += 1; sp = 'train'; rr = [(random.uniform(0.75, 1.3), random.uniform(-0.25, 0.25), random.uniform(-0.25, 0.25)) for _ in range(reps)]
        for j, (f, dx, dy) in enumerate(rr):
            W = o['W'] * f; cx = o['tv'][0] + dx * W; cy = o['tv'][1] + dy * W
            c, to = canvas(o, W, cx, cy)
            gold = [to(o['tv'])] + [to(p) for p in o['others']]
            pts = list(gold)
            cand = infer(old, c)
            for x, y, w, h, sc in cand.T[np.argsort(-cand[4])]:
                if sc < 0.5: break
                if all(np.hypot(x - px, y - py) > (40 if i == 0 else 15) for i, (px, py) in enumerate(gold)) and all(np.hypot(x - px, y - py) > 10 for px, py in pts):
                    pts.append((x, y)); npseudo += 1
            name = f"{o['id']}_{j}"; c.save(f'{ds}/images/{sp}/{name}.jpg', quality=92)
            with open(f'{ds}/labels/{sp}/{name}.txt', 'w') as fh:
                for x, y in pts:
                    if 0 <= x < NET and 0 <= y < NET: fh.write(f'0 {x / NET:.5f} {y / NET:.5f} {BOX / NET:.5f} {BOX / NET:.5f}\n')
    json.dump(meta, open(f'{ds}/meta.json', 'w'))
    groups = {g: sum(m['group'] == g for m in meta) for g in ('alt', 'v48')}
    log(f'Fabian: {nt} Darts zum Training ({nt * reps} Bilder), {nv} zurückgehalten {groups}, {npseudo} Zusatz-Spitzen')
    return nt, nv


# ---------------------------------------------------------------- offene Daten (scorelens-rf10)
def download_rf10(dst):
    os.makedirs(dst, exist_ok=True)
    for name in RF10:
        p = os.path.join(dst, name + '.zip')
        if os.path.exists(p) and zipfile.is_zipfile(p): continue
        log('lade', name)
        urllib.request.urlretrieve(HF + name + '.zip', p + '.part'); os.replace(p + '.part', p)


def rf10_tips(z, lblname, kind, W, H):
    v = z.read(lblname).decode(errors='ignore').split('\n'); out = []
    for line in v:
        a = line.split()
        if not a: continue
        a = [float(x) for x in a]
        if kind[0] == 'kp':
            i = 5 + 3 * kind[1]
            if len(a) >= i + 3 and a[i + 2] > 0: out.append((a[i] * W, a[i + 1] * H))
        elif int(a[0]) == kind[1]:
            xs, ys = (a[1::2], a[2::2]) if len(a) > 5 else ([a[1]], [a[2]])  # Kasten oder Polygon
            out.append((np.mean(xs) * W, np.mean(ys) * H))
    return out


def build_rf10(src, ds, seed=2, val_share=0.05):
    """Offene Bilder verkleinert auf ein 640er Feld legen: Board ungefähr so groß wie im App-Fenster (ca. 45 %)."""
    random.seed(seed)
    for sp in ('train', 'val'):
        os.makedirs(f'{ds}/images/{sp}', exist_ok=True); os.makedirs(f'{ds}/labels/{sp}', exist_ok=True)
    n = {'train': 0, 'val': 0}; tips = 0
    for name, kind in RF10.items():
        with zipfile.ZipFile(os.path.join(src, name + '.zip')) as z:
            for img in sorted(x for x in z.namelist() if '/images/' in x):
                lbl = img.replace('/images/', '/labels/').rsplit('.', 1)[0] + '.txt'
                if lbl not in z.namelist(): continue
                try: im = Image.open(io.BytesIO(z.read(img))).convert('RGB')
                except Exception: continue
                W, H = im.size
                pts = rf10_tips(z, lbl, kind, W, H)
                if not pts: continue
                f = random.uniform(0.5, 1.0) * NET / max(W, H)
                im = im.resize((max(1, round(W * f)), max(1, round(H * f))))
                ox = random.randint(0, NET - im.width); oy = random.randint(0, NET - im.height)
                c = Image.new('RGB', (NET, NET), (114, 114, 114)); c.paste(im, (ox, oy))
                sp = 'val' if random.random() < val_share else 'train'
                stem = f"{name.split('__')[1][:12]}_{n[sp]:05d}"
                c.save(f'{ds}/images/{sp}/{stem}.jpg', quality=90)
                with open(f'{ds}/labels/{sp}/{stem}.txt', 'w') as fh:
                    for x, y in pts:
                        x = x * f + ox; y = y * f + oy
                        if 0 <= x < NET and 0 <= y < NET: fh.write(f'0 {x / NET:.5f} {y / NET:.5f} {BOX / NET:.5f} {BOX / NET:.5f}\n'); tips += 1
                n[sp] += 1
    log(f'offene Daten: {n["train"]} Bilder Training, {n["val"]} Prüfung, {tips} Spitzen')
    return n


def cached(build, ds, archive, *args, **kw):
    """Datensatz bauen oder aus dem Drive-Zwischenstand holen."""
    if os.path.exists(os.path.join(ds, 'fertig')): return
    if os.path.exists(archive):
        log('Datensatz aus Zwischenstand:', os.path.basename(archive))
        shutil.unpack_archive(archive, ds); open(os.path.join(ds, 'fertig'), 'w').close(); return
    shutil.rmtree(ds, ignore_errors=True)
    build(*args, ds, **kw)
    open(os.path.join(ds, 'fertig'), 'w').close()
    shutil.make_archive(archive[:-4], 'zip', ds)


def yaml(path, root, train, val):
    t = '\n'.join(f'  - {x}' for x in train)
    open(path, 'w').write(f'path: {root}\ntrain:\n{t}\nval: {val}\nnames:\n  0: tip\n')
    return path


def mix_dir(rf_ds, mix, n, seed=3):
    """n zufällige offene Bilder fürs Feintuning (damit fremde Boards nicht vergessen werden)."""
    random.seed(seed)
    os.makedirs(f'{mix}/images', exist_ok=True); os.makedirs(f'{mix}/labels', exist_ok=True)
    ims = sorted(glob.glob(f'{rf_ds}/images/train/*.jpg'))
    for p in random.sample(ims, min(n, len(ims))):
        s = os.path.basename(p)[:-4]
        shutil.copy(p, f'{mix}/images/{s}.jpg'); shutil.copy(f'{rf_ds}/labels/train/{s}.txt', f'{mix}/labels/{s}.txt')
    return f'{mix}/images'


# ---------------------------------------------------------------- Training
def ckpt_epoch(pt):
    """Letzter fertiger Durchgang eines Zwischenstands, -1 = nicht fortsetzbar (fertig, kaputt oder ohne Optimierer)."""
    import torch
    try: ck = torch.load(pt, map_location='cpu', weights_only=False)  # eigene Datei aus diesem Training
    except Exception: return -1
    return ck.get('epoch', -1) if ck.get('optimizer') is not None else -1


def epochs_done(run):
    """Anzahl fertiger Durchgänge laut results.csv (wird beim Fortsetzen ergänzt)."""
    p = os.path.join(run, 'results.csv')
    if not os.path.exists(p): return 0
    return max(0, sum(1 for line in open(p) if line.strip()) - 1)


def train(init, data, epochs, project, name, **kw):
    """Training mit Fortsetzen: liegt ein fortsetzbares last.pt im Drive, geht es dort weiter.

    Fehler vom 19.12.: Ultralytics startet bei einem nicht fortsetzbaren last.pt still ein neues Training
    auf seinem Beispiel-Datensatz (coco8, 100 Durchgänge), und danach galt der Lauf als fertig.
    Jetzt: Fortsetzen nur mit geprüftem Zwischenstand und immer mit unseren Daten, sonst sauber neu;
    „fertig“ erst, wenn results.csv alle Durchgänge hat.
    """
    from ultralytics import YOLO
    run = os.path.join(project, name); done = os.path.join(run, 'fertig')
    last = os.path.join(run, 'weights', 'last.pt')
    if os.path.exists(done) and epochs_done(run) >= epochs: log(name, 'schon fertig'); return last
    if os.path.exists(done): os.remove(done)
    ep = ckpt_epoch(last) if os.path.exists(last) else -1
    if ep >= 0:
        log(name, f'wird fortgesetzt nach Durchgang {ep + 1} von {epochs}')
        YOLO(last).train(resume=True, data=data)
    else:
        if os.path.exists(run):
            old = f'{run}-alt-{time.strftime("%H%M%S")}'
            log(name, 'Zwischenstand nicht fortsetzbar, beginnt neu (alter Stand:', os.path.basename(old) + ')')
            os.rename(run, old)
        log(name, f'startet ({epochs} Durchgänge)')
        YOLO(init).train(data=data, epochs=epochs, imgsz=NET, project=project, name=name, exist_ok=True,
                         plots=False, patience=100, **kw)
    n = epochs_done(run)
    if n < epochs:
        raise SystemExit(f'{name}: nur {n} von {epochs} Durchgängen fertig. Bitte nochmal „Alle ausführen“.')
    open(done, 'w').close()
    return last


def export(pt, dst):
    """ONNX wie tip640-n2: Eingang images 1x3x640x640, Ausgabe output0 1x5x8400, ohne NMS.
    Neu exportiert, wenn das Training seit dem letzten Export weitergelaufen ist."""
    from ultralytics import YOLO
    if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(pt): return dst
    p = YOLO(pt).export(format='onnx', imgsz=NET, opset=18, simplify=True, dynamic=False)
    shutil.copy(p, dst)
    return dst


# ---------------------------------------------------------------- Messen
def evaluate(path, meta):
    """Wie evalh.py: Fenster leicht verschoben (6 %), Spitze ≤ 15 Videopixel. Dazu Sicherheits-Tabelle (th.py)."""
    sess = session(path); random.seed(7)
    res = {'alt': [0, 0, 0], 'v48': [0, 0, 0]}; sure = []
    for m in meta:
        if not m['hold']: continue
        W = m['W']; a = random.uniform(0, 6.28); r = 0.06 * W
        c, to = canvas(m, W, m['tv'][0] + r * np.cos(a), m['tv'][1] + r * np.sin(a)); k = NET / W
        o = infer(sess, c); tx, ty = to(m['tv']); oth = [to(p) for p in m['others']]
        R = res[m['group']]; R[2] += 1
        if o.shape[1]:
            d = np.hypot(o[0] - tx, o[1] - ty) / k
            R[0] += int(d.min() <= 15)
            ok = [i for i in range(o.shape[1]) if d[i] <= 150 and all(np.hypot(o[0, i] - px, o[1, i] - py) / k > 15 for px, py in oth)]
            if ok:
                i = max(ok, key=lambda i: o[4, i]); R[1] += int(d[i] <= 15); sure.append((float(o[4, i]), bool(d[i] <= 15)))
    S = np.array(sure) if sure else np.zeros((0, 2))
    th = {t: [int((S[:, 0] >= t).sum()), int(S[S[:, 0] >= t, 1].sum())] for t in (0.25, 0.3, 0.35, 0.4, 0.5)}
    return {'nah': {g: v[0] for g, v in res.items()}, 'beste': {g: v[1] for g, v in res.items()},
            'anzahl': {g: v[2] for g, v in res.items()}, 'sicher': th}


def speed(path, runs=30):
    """Rechenzeit pro Bild, ein CPU-Thread (wie Safari: numThreads = 1)."""
    s = session(path, threads=1); x = np.random.rand(1, 3, NET, NET).astype(np.float32)
    for _ in range(3): s.run(None, {'images': x})
    t = time.perf_counter()
    for _ in range(runs): s.run(None, {'images': x})
    return (time.perf_counter() - t) / runs * 1000


def report(results, out):
    """Kennzahlen als Text + JSON. results: {name: {'eval':..., 'ms':..., 'mb':...}}"""
    base = results.get('tip640-n2')
    lines = ['Nachtraining 3 – Ergebnis', '',
             'Spitze richtig (≤ 7 mm), beste Spitze je Dart. "alt" = Prüfsatz von n2 (143 Darts), "v48" = Export 19.12. 11:01.',
             'Zeit = ms pro Bild mit einem CPU-Thread; Faktor = wie viel langsamer als tip640-n2 (zählt fürs iPhone).', '']
    lines.append(f'{"Netz":<16}{"alt":>10}{"v48":>10}{"zusammen":>11}{"nah alt":>9}{"ms":>8}{"Faktor":>8}{"MB":>6}')
    for n, r in results.items():
        e = r['eval']; a = e['anzahl']; b = e['beste']
        tot = f"{b['alt'] + b['v48']}/{a['alt'] + a['v48']}"
        f = r['ms'] / base['ms'] if base else 1
        lines.append(f"{n:<16}{b['alt']:>5}/{a['alt']:<4}{b['v48']:>5}/{a['v48']:<4}{tot:>11}{e['nah']['alt']:>9}{r['ms']:>8.0f}{f:>8.1f}{r['mb']:>6.1f}")
    lines += ['', 'Sichere Spitzen (Netz-Sicherheit ≥ Schwelle: gewählt / davon richtig):']
    for n, r in results.items():
        lines.append(f'{n:<16}' + '  '.join(f'{t}: {v[0]}/{v[1]}' for t, v in r['eval']['sicher'].items()))
    txt = '\n'.join(lines)
    open(os.path.join(out, 'kennzahlen.txt'), 'w').write(txt + '\n')
    json.dump(results, open(os.path.join(out, 'kennzahlen.json'), 'w'), indent=1)
    print(txt)
    return txt
