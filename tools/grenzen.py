"""Nachfrage-Grenzen prüfen (ab Version 51): Netz-Sicherheit je Kamera-Dart gegen das markierte Feld.

Aufruf: python3 tools/grenzen.py <export-ordner> [...] [--since=ZEIT] [--cam=ID]
Ordnet jeden Kamera-Dart im Spiel (cameraDarts mit q = {s, n, a}) dem markierten
Trainingsbild der zählenden Kamera zu (gleicher Vorschlag, höchstens 3 s Abstand).
Zeigt, wie oft der erste Vorschlag richtig war, getrennt nach gefragt/nicht gefragt,
und für Grenzen S (Netz-Sicherheit), A (Anteil zweitbestes Feld), N (Bilder mit Fund),
wie viele gefragte Darts ohne Nachfrage gezählt würden und wie viele davon falsch wären.
"""
import collections, json, os, sys

args = [a for a in sys.argv[1:] if not a.startswith('--')]
opt = dict(a[2:].split('=', 1) for a in sys.argv[1:] if a.startswith('--') and '=' in a)
since = int(opt.get('since', 0))
rows = []
for folder in args:
    d = json.load(open(os.path.join(folder, 'labels.json')))
    samples = [s for s in d['samples'] if s.get('time', 0) > since]
    # Zählende Kamera: von ihr kommen die Bilder zu von Hand eingetragenen Darts.
    cam = opt.get('cam') or (collections.Counter(s.get('cam') for s in samples if s.get('manual')).most_common(1) or [(None,)])[0][0]
    pool = [s for s in samples if s.get('cam') == cam and not s.get('manual')]
    used = set()
    for e in d.get('cameraDarts', []):
        if e.get('event') or not e.get('q') or e.get('time', 0) <= since:
            continue
        t = int(str(e['id']).split('-')[0])
        cands = [(abs(s['time'] - t), i) for i, s in enumerate(pool) if i not in used and abs(s['time'] - t) < 3000
                 and str(s.get('guessLabel') or '').rstrip('?') == e['label'].rstrip('?')]
        if cands:
            i = min(cands)[1]
            used.add(i)
            rows.append({**e, 'truth': pool[i]['label']})

ok = lambda r: r['label'].rstrip('?') == r['truth']
asked = [r for r in rows if r.get('asked')]
free = [r for r in rows if not r.get('asked')]
print(f'Zugeordnet {len(rows)} Kamera-Darts; erster Vorschlag richtig {sum(map(ok, rows))}/{len(rows)}')
print(f'Nicht gefragt {len(free)}, davon falsch {sum(not ok(r) for r in free)}; '
      f'gefragt {len(asked)}, erster Vorschlag richtig {sum(map(ok, asked))}')
nofind = [r for r in rows if r['q']['n'] == 0]
print(f'Netz ohne Fund (n=0) {len(nofind)}, erster Vorschlag richtig {sum(map(ok, nofind))}')
for r in asked:
    if not ok(r):
        print(f'  gefragt, Vorschlag falsch: {r["label"]} statt {r["truth"]}  q={r["q"]}')
print('Grenze S/A/N: gefragte Darts, die automatisch zählen würden / davon falsch')
for S in (0.35, 0.4, 0.45, 0.5):
    for A in (0.2, 0.25, 0.3, 0.4):
        sel = [r for r in asked if r['q']['s'] >= S and r['q']['a'] < A and r['q']['n'] >= 2]
        print(f'  S≥{S} A<{A} N≥2: {len(sel)} / {sum(not ok(r) for r in sel)}')
