"""Kurze Zusammenfassung eines Trainings-Exports, ohne Bilder anzusehen.

Aufruf: python3 tools/summary.py <entpackter-export-ordner> [--since=ZEIT]
Zählt Würfe, Kamera richtig/falsch, übersehen/korrigiert, Felder und
verdächtige Markierungen. --since=ZEIT (ms) nimmt nur neuere Würfe, damit
alte Exporte nicht erneut ausgewertet werden. Am Ende steht die Zeit des
neuesten Wurfs für die Liste „Ausgewertete Exporte“ in STAND.md.
"""
import collections, datetime, json, os, sys

args = [a for a in sys.argv[1:] if not a.startswith('--since=')]
since = max([int(a[8:]) for a in sys.argv[1:] if a.startswith('--since=')] or [0])
samples = [s for s in json.load(open(os.path.join(args[0], 'labels.json')))['samples']
           if s.get('time', 0) > since]
samples.sort(key=lambda s: s.get('time', 0))
if not samples:
    sys.exit('Keine neuen Würfe.')


def base(label):
    return str(label or '–').rstrip('?').lstrip('DT')


def day(t):
    return datetime.datetime.fromtimestamp(t / 1000).strftime('%d.%m. %H:%M')


darts = [s for s in samples if s.get('isDart')]
print(f'{len(samples)} Beispiele, {len(darts)} Darts, {day(samples[0]["time"])} bis {day(samples[-1]["time"])}')
auto = [s for s in darts if not s.get('manual')]
ok = [s for s in auto if s.get('guessLabel') == s.get('label')]
okf = [s for s in auto if base(s.get('guessLabel')) == base(s.get('label'))]
print(f'Trainingsmodus: Vorschlag richtig {len(ok)}/{len(auto)}, Feld richtig {len(okf)}/{len(auto)}')
for s in auto:
    if s not in ok:
        print(f'  falsch: Kamera {s.get("guessLabel")} statt {s.get("label")}  ({s["file"]})')
man = collections.Counter(s['manual'] for s in darts if s.get('manual'))
print('Im Spiel von Hand:', dict(man) or 'nichts')
for s in darts:
    if s.get('manual'):
        print(f'  {s["manual"]}: {s.get("cameraLabel") or "–"} -> {s.get("label")}  ({s["file"]})')
notes = [s for s in samples if s.get('note')]
if notes:
    print(f'Gemeldete Probleme ({len(notes)}, beim Training auslassen):')
    for s in notes:
        print(f'  {day(s["time"])}: {s["note"]}  ({s["file"]})')
fields = collections.Counter(base(s.get('label')) for s in darts)
print('Felder:', ', '.join(f'{k} {v}' for k, v in fields.most_common()))
problems = collections.Counter(base(s.get('label')) for s in darts if s.get('manual') or s not in ok)
print('Probleme je Feld:', ', '.join(f'{k} {v}' for k, v in problems.most_common()) or 'keine')
# Spitze genau auf der Bildmitte des Board-Bilds heißt: nie verschoben, also unmarkiert.
lazy = [s['file'] for s in darts if s.get('tip') and s.get('size') == 900 and s['tip'] == {'x': 450, 'y': 450}]
if lazy:
    print('Vermutlich nicht markiert (Spitze in der Bildmitte):', ', '.join(lazy))
# Ab Version 27: alle Kamera-Darts im Spiel -> Accuracy und Recall mit 95-%-Konfidenzintervall.
cam_all = [e for e in json.load(open(os.path.join(args[0], 'labels.json'))).get('cameraDarts', []) if e.get('time', 0) > since]
# Ab Version 41 stehen dort auch Kamera-Ereignisse (event: pause, kalibriert, weiter, nicht-gefunden; ab Version 45 nur-training = Dart einer weiteren Kamera).
events = [e for e in cam_all if e.get('event')]
cam = [e for e in cam_all if not e.get('event')]
if events:
    print('Kamera-Ereignisse:', ', '.join(f'{k} {v}' for k, v in collections.Counter(
        f"{e['event']}" + (f" ({e['text']})" if e.get('text') and e['event'] in ('pause', 'nur-training', 'ignoriert') else '') for e in events).most_common()))
if cam:
    n_cam, n_ue = len(cam), man.get('übersehen', 0)
    n_ko = man.get('korrigiert', 0)
    asked = sum(1 for e in cam if e.get('asked'))
    # Ab Version 49: im Trainingsmodus wird erst beim Markieren nachgefragt (deferred).
    deferred = sum(1 for e in cam if e.get('deferred'))

    def wilson(k, n, z=1.96):
        if not n:
            return 0, 0
        p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d
        h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** .5) / d
        return 100 * (c - h), 100 * (c + h)

    total = n_cam + n_ue  # alle echten Darts im Spiel
    # Von Hand geändert: mit '?' = Nachfrage, richtige Taste fehlte (selbst eingetippt, Punkte stimmten);
    # ohne '?' = Kamera hatte still falsch gezählt (nachträglich korrigiert).
    kor = [s for s in darts if s.get('manual') == 'korrigiert']
    ask_miss = sum(1 for s in kor if str(s.get('cameraLabel') or '').endswith('?'))
    # Ohne cameraLabel: Kamera-Dart war am Handy nicht mehr in der Liste (nur die letzten 6).
    # Ab Version 49 sind das fast immer Korrekturen nach der Nachfrage beim Markieren
    # (21.12.: alle 10 so, per tools/grenzen.py geprüft), also nicht still falsch.
    unknown = sum(1 for s in kor if not s.get('cameraLabel'))
    silent = len(kor) - ask_miss - (unknown if deferred else 0)
    auto_ok = n_cam - asked - silent
    ask_ok = asked - ask_miss - (unknown if deferred else 0)
    for name, k in (('Automatisch richtig (ohne Nachfrage)', auto_ok),
                    ('Richtig mit Nachfrage-Taste', auto_ok + ask_ok),
                    ('Recall (Dart gefunden)', n_cam)):
        lo, hi = wilson(k, total)
        print(f'Spiel: {name} {k}/{total} = {100 * k / total:.1f} % (95-%-KI {lo:.1f}–{hi:.1f} %)')
    print(f'Spiel: Nachfrage-Quote {asked}/{n_cam}, davon richtige Taste fehlte {ask_miss}; '
          f'still falsch gezählt {silent}, übersehen {n_ue}')
    if deferred:
        moved = sum(1 for s in darts if s.get('relabel'))
        print(f'Spiel: davon erst beim Markieren gefragt {deferred}; beim Markieren Zahl geändert {moved}')
    ms = sorted(e['netMs'] for e in cam if e.get('netMs'))
    if ms:  # ab Version 50: Rechenzeit des Netzes pro Dart (Kamera-Handy)
        print(f'Spiel: Netz-Rechenzeit pro Dart Median {ms[len(ms) // 2]} ms, 90 % unter {ms[int(len(ms) * 0.9)]} ms, max {ms[-1]} ms')
print('Kalibrierungen:', len({json.dumps(s.get('calib')) for s in samples}),
      '| Videogröße:', dict(collections.Counter(f'{s["video"]["w"]}x{s["video"]["h"]}' for s in samples if s.get('video'))))
print(f'Neuester Wurf: --since={samples[-1]["time"]}')
