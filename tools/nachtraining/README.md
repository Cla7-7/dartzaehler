# Nachtraining des Spitzen-Netzes

Braucht Python mit `torch`, `torchvision` (gleiche Quelle wie torch), `ultralytics`, `onnx`, `onnxruntime`, `Pillow`.
Pfade stehen oben in den Skripten (`/tmp/ex` = entpackte Exporte als `dart-training-JJJJ-MM-TT-HH-MM/`, `/tmp/ds` = Datensatz, `/tmp/ft` = Arbeitsordner).

1. `conv.py`: Gewichte aus `models/tip640.onnx` in ein Ultralytics-YOLO11n übertragen (`base.pt`), prüft Abweichung < 0,001.
   BatchNorm ist dabei zur Identität gefaltet und bleibt beim Training eingefroren (`train.py`).
2. `build.py /tmp/ds 3`: Datensatz bauen. Pro markiertem Dart das Board-Bild nach dem Wurf im Maßstab der App
   (2,2 x Board-Durchmesser auf 640 px), 3 zufällig verschobene/gezoomte Ausschnitte. Label = markierte Spitze,
   frühere Darts derselben Aufnahme (< 15 s) und sichere Funde des alten Netzes (≥ 0,5) weit weg von der Spitze.
   Zurückgehalten: Export `HOLD` und `docs/testsatz.json`. Darts mit gemeldetem Problem fallen weg.
3. `train.py NAME 25`: Training (CPU ca. 3,5 min pro Durchgang, Mac M1 deutlich schneller mit `device='mps'`).
4. Export: `YOLO('runs/NAME/weights/last.pt').export(format='onnx', imgsz=640)`.
5. `evalh.py netz.onnx ...`: Spitze bis 15 Videopixel (ca. 7 mm) an den zurückgehaltenen Darts;
   `th.py` zeigt, wie oft die beste Spitze ab welcher Netz-Sicherheit stimmt (für `NET_SURE` in camera.js).

Nachtraining 3 (Google Colab, GPU): `nachtraining3.ipynb` mit `n3.py`, Anleitung in `COLAB.md`.
Vortraining auf offenen Daten (scorelens-rf10), dann Feintuning; YOLO11n und YOLO11s; misst Spitze und Rechenzeit neben `tip640-n2`.

Nachtraining 4 (Colab): `nachtraining4.ipynb` mit `n4.py` (nutzt `n3.py`), Anleitung oben in `COLAB.md`.
Weitertraining ab n3s in 640 und 960 px, strengere Auswahl (`why_skip`), Prüfgruppen alt, v48, v54.
