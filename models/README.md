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
| `tip640-n2.onnx` | findet Dart-Spitzen, Nachtraining 2 (YOLO11n, 640×640), **in Benutzung** | `9ab41a5941d098cc1a66f77081b086b67bc1ae78a922dc08294ba785cb6c2934` |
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
