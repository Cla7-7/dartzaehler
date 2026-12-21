# Nachtraining 4 in Google Colab – Anleitung

Dauer: ca. 1–1,5 Stunden Rechnen. Kosten: keine (Colab-Gratis-GPU). Wie Nachtraining 3, nur Schritt 1 und 2 sind anders.

1. **Neue Exporte ins Drive:** drive.google.com → „Meine Ablage“ → „Dart Training“ öffnen und alle Export-ZIPs aus
   „Dart Training/ausgewertet“ auf dem Mac hineinziehen (mindestens alle ab 19.12. mittags). Doppelte schaden nicht.
   Den Ordner „nachtraining3“ im Drive nicht löschen: dort liegt das Netz n3s, auf dem Nachtraining 4 aufbaut.
2. **Notebook öffnen (Chrome):**
   https://colab.research.google.com/github/cla7-7/dartzaehler/blob/main/tools/nachtraining/nachtraining4.ipynb
3. **GPU wählen:** „Laufzeit“ → „Laufzeittyp ändern“ → „T4-GPU“ → „Speichern“.
4. **Starten:** „Laufzeit“ → „Alle ausführen“, Warnung mit „Trotzdem ausführen“ bestätigen, Drive-Zugriff erlauben.
   Schritt 3 zeigt, wie viele Darts ins Training gehen und wie viele weggelassen werden.
5. **Warten:** Tab offen, Mac wach. Bei Abbruch „Laufzeit trennen und löschen“, dann wieder „Alle ausführen“.
6. **Ergebnis hochladen:** aus „Dart Training/nachtraining4/ergebnis“ `kennzahlen.txt`, `tip640-n4s.onnx`, `tip960-n4s.onnx`.

Was neu ist: Start ab n3s statt neuem Vortraining; weggelassen werden gemeldete Probleme, vermutlich nicht markierte
Bilder (Spitze genau in der Bildmitte) und übertragene Spitzen, bei denen die zweite Kamera selbst ein anderes Feld sah
(z. B. 5 statt 12). Zurückgehalten zum Messen: wie bisher plus Exporte 21.12. 21:52 und 22:15. Zwei Größen:
640 px (wie heute) und 960 px (feiner, ca. 2,3x Rechenzeit). Eingebaut wird nur, was am Prüfsatz besser ist als n3s.

# Nachtraining 3 in Google Colab – Anleitung

Dauer: ca. 1–1,5 Stunden Rechnen, davon 5 Minuten zum Einrichten. Kosten: keine (Colab-Gratis-GPU).

1. **Ordner ins Google Drive laden:** drive.google.com öffnen, links „Neu“ → „Ordner hochladen“ und den Ordner
   „Dart Training“ vom Schreibtisch wählen (mit dem Unterordner „ausgewertet“). Er muss direkt in „Meine Ablage“ liegen.
   Das Notebook nimmt alle Export-ZIPs darin, auch neue, die noch nicht ausgewertet sind.
2. **Notebook öffnen:**
   https://colab.research.google.com/github/cla7-7/dartzaehler/blob/main/tools/nachtraining/nachtraining3.ipynb
3. **GPU wählen:** oben „Laufzeit“ → „Laufzeittyp ändern“ → „T4-GPU“ → „Speichern“.
4. **Starten:** „Laufzeit“ → „Alle ausführen“. Colab warnt, dass das Notebook nicht von Google ist: „Trotzdem ausführen“.
   Dann fragt Google nach Zugriff auf dein Drive: dein Konto wählen und erlauben.
5. **Warten:** Tab offen lassen, ab und zu reinschauen. Trennt Colab die Verbindung, einfach wieder
   „Laufzeit“ → „Alle ausführen“: es geht beim letzten Zwischenstand weiter (liegt im Drive unter
   „Dart Training/nachtraining3“). Ist ein Zwischenstand unbrauchbar, beginnt nur dieses eine Training neu
   (der alte Stand bleibt als Ordner `…-alt-UHRZEIT` liegen), fertige Trainings werden übersprungen.
6. **Ergebnis hochladen:** Wenn unten „Fertig“ steht, im Drive den Ordner „Dart Training/nachtraining3/ergebnis“ öffnen
   und diese drei Dateien im Chat hochladen: `kennzahlen.txt`, `tip640-n3n.onnx`, `tip640-n3s.onnx`.

Danach prüft Claude, ob ein neues Netz besser als das jetzige (`tip640-n2`) ist und schnell genug fürs iPhone,
und baut es per Pull Request in die App ein.

## Was das Notebook macht

- Entpackt deine Exporte, lässt Darts mit gemeldetem Problem weg, schneidet jedes Board-Bild wie die App zu (`n3.py`).
- Zurückgehalten, nur zum Messen: Prüfsatz von n2 (Exporte 17.12. 22:04, 18.12. 16:04, fester Testsatz, 143 Darts)
  und Export 19.12. 11:01 (Version 48).
- Lädt offene Dart-Bilder (Bayernator/scorelens-rf10-quellen, 8 Roboflow-Sätze, CC BY 4.0, nur Bilder und Labels).
- Trainiert zwei Netze: YOLO11n (so schnell wie heute) und YOLO11s (genauer, ca. 3x mehr Rechenzeit),
  je erst auf den offenen Bildern, dann mit deinen Darts (dabei 800 offene Bilder gemischt, damit fremde Boards nicht vergessen werden).
  Startgewichte: offizielle COCO-Gewichte von Ultralytics (`yolo11n.pt`, `yolo11s.pt`).
- Misst wie `evalh.py` (Spitze ≤ 7 mm im App-Maßstab) und die Rechenzeit pro Bild mit einem CPU-Thread, jeweils neben `tip640-n2`.
- Deine Bilder liegen dabei in deinem Google Drive (nur das Board zu sehen). Danach kannst du „Dart Training“ im Drive löschen.
