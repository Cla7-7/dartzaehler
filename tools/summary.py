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
fields = collections.Counter(base(s.get('label')) for s in darts)
print('Felder:', ', '.join(f'{k} {v}' for k, v in fields.most_common()))
problems = collections.Counter(base(s.get('label')) for s in darts if s.get('manual') or s not in ok)
print('Probleme je Feld:', ', '.join(f'{k} {v}' for k, v in problems.most_common()) or 'keine')
# Spitze genau auf der Bildmitte des Board-Bilds heißt: nie verschoben, also unmarkiert.
lazy = [s['file'] for s in darts if s.get('tip') and s.get('size') == 900 and s['tip'] == {'x': 450, 'y': 450}]
if lazy:
    print('Vermutlich nicht markiert (Spitze in der Bildmitte):', ', '.join(lazy))
print('Kalibrierungen:', len({json.dumps(s.get('calib')) for s in samples}),
      '| Videogröße:', dict(collections.Counter(f'{s["video"]["w"]}x{s["video"]["h"]}' for s in samples if s.get('video'))))
print(f'Neuester Wurf: --since={samples[-1]["time"]}')
