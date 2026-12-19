# Netze für die automatische Kalibrierung

`crossings.onnx` und `orientation.onnx` stammen aus [geforcefan/dartscribe](https://huggingface.co/geforcefan/dartscribe)
(Stand `9e1ca72df0c1bfe1ecdc79903ec302b47482a1f2`), Lizenz AGPL-3.0 (`LICENSE-AGPL-3.0.txt`). Unverändert übernommen.

| Datei | Aufgabe | SHA-256 |
|---|---|---|
| `crossings.onnx` | findet Bull und die 80 Drahtkreuzungen (YOLO11n, 960×960) | `dc80de8266b92cff3d5c67073f46b5d49c45f688e75877c0579ed9a92928945e` |
| `orientation.onnx` | erkennt, wo die 20 liegt (YOLO11n classify, 512×512) | `bf873efef398feb356ea91990767bbee8eb1d3e2d4f2341f304783bc3ea24322` |

Nur ONNX-Dateien (keine Pickle-Dateien) übernehmen. Ausgeführt werden sie mit ONNX Runtime Web (`vendor/ort/`, MIT, Version 1.31.1).

## Dart-Spitzen

| Datei | Aufgabe | SHA-256 |
|---|---|---|
| `tip640-n3s.onnx` | findet Dart-Spitzen, Nachtraining 3 (YOLO11s, 640×640), **in Benutzung** seit Version 50 | `b10aff11082fe85c51da2eb3cc8fb51f23a26a11c460e1cc28760601cf545a72` |
| `tip640-n2.onnx` | findet Dart-Spitzen, Nachtraining 2 (YOLO11n, 640×640), bis Version 49, Rückfall | `9ab41a5941d098cc1a66f77081b086b67bc1ae78a922dc08294ba785cb6c2934` |
| `tip640.onnx` | findet Dart-Spitzen, dartscribe-Original (YOLO11n, 640×640), Vergleichsbasis | `87d1d6e491e70c34380584efa0b9a979315e8412a28f0e76cb2c7a0f71872281` |

`tip640.onnx` ist `darts.onnx` aus demselben dartscribe-Stand (SHA-256 `ddc167227e98365192d8…`), nur mit 640×640 statt 1280×1280
Eingang neu exportiert: Gewichte aus der ONNX-Datei in ein Ultralytics-YOLO11n übernommen (Abweichung der Ausgabe < 0,001)
und wieder als ONNX gespeichert, Gewichte unverändert. Benutzt wird es auf einem Ausschnitt um den neuen Dart im gleichen
Maßstab wie das 1280er Vollbild, an 21 echten Würfen genauso gut wie das Original (17/21 richtig, Bildvergleich allein 13/21).

`tip640-n1.onnx` (Nachtraining 1, 17.12.2026, seit Version 47 nur noch in der Git-Historie) war `tip640.onnx`, weitertrainiert mit Fabians eigenen markierten Darts
(260 Darts aus den Exporten 15.–17.12., je 3 verschobene/gezoomte Ausschnitte, 25 Durchgänge, AdamW 5e-4, auf CPU).
Trainiert im selben Maßstab wie die App seit Version 42 (Fenster = 2,2 x Board-Durchmesser, aus dem Board-Bild nach dem Wurf).
Als abgeleitetes Werk von dartscribe ebenfalls AGPL-3.0. Die Trainingsbilder liegen nicht im Repo.
Zurückgehalten (nie trainiert): Export 17.12. 22:04 (Version 42, 47 Darts) und der feste Testsatz vom 16.12. (39 Darts).
Spitze bis 7 mm genau, im Maßstab der App (`tools/nachtraining/evalh.py`):

| Netz | Version-42-Darts | Testsatz 16.12. |
|---|---|---|
| `tip640.onnx` | 13/47 | 20/39 |
| `tip640-n1.onnx` | 30/47 | 29/39 |

`tip640-n2.onnx` (Nachtraining 2, 18.12.2026): wieder ab `tip640.onnx`, mit allen markierten Darts vom 15.–18.12.
(734 Darts, je 2 Ausschnitte, 15 Durchgänge, sonst wie oben). Zusätzlich zurückgehalten: Export 18.12. 16:04
(Version 46, zwei Kameras, 57 Darts). Spitze bis 7 mm, beste Spitze des Netzes:

| Netz | Version-42-Darts | Version-46-Darts | Testsatz 16.12. |
|---|---|---|---|
| `tip640.onnx` | 13/47 | 28/57 | 20/39 |
| `tip640-n1.onnx` | 30/47 | 43/57 | 29/39 |
| `tip640-n2.onnx` | 31/47 | 42/57 | 32/39 |

Ab Netz-Sicherheit 0,35 (`NET_SURE`) wählt `n2` an allen 143 zurückgehaltenen Darts 85 Spitzen (74 richtig, 87 %),
`n1` 71 (61 richtig, 86 %): gleiche Trefferquote, ein Fünftel mehr sichere Fälle.

Skripte zum Wiederholen: `tools/nachtraining/` (siehe README dort).

`tip640-n3s.onnx` (Nachtraining 3, 19.12.2026, Google Colab, `tools/nachtraining/nachtraining3.ipynb`): YOLO11s ab den
COCO-Gewichten von Ultralytics, erst 15 Durchgänge auf offenen Dart-Bildern vortrainiert
([Bayernator/scorelens-rf10-quellen](https://huggingface.co/datasets/Bayernator/scorelens-rf10-quellen): 8 Roboflow-Sätze,
je CC BY 4.0, Urheber siehe dort), dann 30 Durchgänge mit allen markierten Darts von Fabian bis 19.12.
Zurückgehalten: Prüfsatz von n2 (135 auswertbare Darts) und Export 19.12. 11:01 (Version 48, 78 Darts).
Spitze bis 7 mm, beste Spitze: n2 139/213, n3s 148/213. Netz sicher (≥ 0,35): n2 111 Darts (94 richtig), n3s 158 (132 richtig).
Rechenzeit (ein CPU-Thread): n2 ca. 62 ms, n3s ca. 166 ms pro Bild. Als Werk mit Ultralytics trainiert: AGPL-3.0.
