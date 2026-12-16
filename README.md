# Dartzähler

Ein einfacher Dartzähler fürs iPad als Web-App. Läuft in Safari, lässt sich auf den Home-Bildschirm legen und funktioniert offline.

## Funktionen

- 501 oder 301, Double-Out oder Single-Out
- Cut Throat (Cricket-Variante): 15–20 und Bull schließen, Punkte gehen an die Gegner, wenigste Punkte gewinnen
- 1 bis 4 Spieler, Reihenfolge frei wählbar, Starter rotiert bei „Nochmal spielen“
- Jeder Dart wird einzeln eingegeben: Single = Zahl tippen, Double/Triple = erst D oder T, dann Zahl
- Tasten für 25, Bull 50 und „Kein Treffer“
- Bust- und Checkout-Erkennung, Checkout-Vorschläge ab 170
- Rückgängig beliebig weit und Korrektur einzelner Darts über den Verlauf
- Spielerprofile mit gespeicherter Statistik (Average, 180er, High Finish, Checkout-Quote …)
- Daten bleiben auf dem Gerät, Backup als Datei

## Dart-Kamera (Test-Version)

Ein zweites Gerät (z. B. iPhone) erkennt die Treffer per Kamera und trägt sie im Spiel auf dem iPad ein.

1. iPad: im Spiel oben auf **Kamera** tippen. Es erscheint ein 4-stelliger Code.
2. iPhone: `camera.html` öffnen (Link steht im Kamera-Fenster auf dem iPad), Code eingeben, **Verbinden**, **Kamera starten**.
3. iPhone hinstellen oder anlehnen (schräg seitlich unterhalb vom Board, ca. 1–1,5 m), das ganze Board muss im Bild sein.
4. Kalibrieren: Die Kamera sucht das Board nach dem Start selbst (Bull und Drahtkreuzungen, dauert einige Sekunden, beim ersten Mal werden ca. 32 MB geladen). Klappt das nicht, öffnet sich am iPad ein Standbild vom iPhone. Die vier Drahtkreuzungen am äußeren Double-Rand antippen (5/20 oben, 13/6 rechts, 17/3 unten, 8/11 links), beim Ziehen zeigt eine Lupe die Stelle. Das gelbe Gitter muss auf den Drähten liegen, dann **Übernehmen**. Ab jetzt wird jeder neue Dart erkannt. Darts ziehen erkennt die Kamera selbst.

So funktioniert es: Die Kamera vergleicht das Bild vor und nach jedem Wurf. Der neue Fleck ist der Dart; seine Spitze ist das Ende, das der Kamera abgewandt ist (die Richtung wird aus der Kalibrierung berechnet). Schatten werden herausgefiltert. Die Kalibrierung rechnet die Spitze auf das Board um und bestimmt das Feld.

Verbindung: über WebRTC (PeerJS, liegt in `vendor/`). Der öffentliche PeerJS-Server vermittelt nur den Verbindungsaufbau, danach gehen nur die Treffer (kein Bild) direkt im WLAN von Gerät zu Gerät. Auf demselben Gerät (zwei Tabs) geht es auch ohne Internet.

Mit **Video-Datei testen** lässt sich die Erkennung an einem aufgenommenen Video ausprobieren.

Automatische Kalibrierung: nutzt die Netze von [dartscribe](https://huggingface.co/geforcefan/dartscribe) (AGPL-3.0, Dateien und Lizenz in `models/`) mit ONNX Runtime Web (`vendor/ort/`, MIT). Alles läuft auf dem iPhone, es geht kein Bild ins Internet.

### Trainingsmodus

Für ein lernendes Erkennungsmodell werden Beispiele gesammelt: Im Kamera-Fenster am iPad (oder auf dem iPhone) „Training“ einschalten. Nach jeder Aufnahme schickt die Kamera vergrößerte Ausschnitte der erkannten Darts ans iPad. Dort tippt man die Stelle an, an der die Spitze im Board steckt („Passt“ / „Kein Dart“). Zeigt der Ausschnitt den Dart nicht, öffnet „Ganzes Board“ das ganze Bild zum Markieren. Liegt die Kamera falsch, wird der Dart im Spiel gleich korrigiert. Zum Sammeln können zwei Handys gleichzeitig filmen (gleicher Code, verschiedene Blickwinkel): Die erste Kamera zählt im Spiel, die zweite liefert nur Trainingsbilder. Kalibriert wird jede im Kamera-Fenster am iPad. Die Beispiele bleiben auf dem iPad und lassen sich im Kamera-Fenster als ZIP (Bilder + `labels.json`) exportieren.

## Aufs iPad bringen

1. Die GitHub-Pages-Adresse in Safari öffnen.
2. Teilen-Symbol → „Zum Home-Bildschirm“.

## Entwicklung

Reines HTML, CSS und JavaScript ohne Build-Schritt.

- Lokal starten: `python3 -m http.server` im Ordner, dann `http://localhost:8000` öffnen
- Tests der Spiellogik und Bilderkennung: `npm test` (Node 20+)
- Erkennung an Trainingsdaten nachrechnen: Export entpacken, dann `python3 tools/replay.py <ordner>` (braucht Pillow), optional mit Einstellungen als JSON, z. B. `'{"refineTip": false}'`
- Nach Änderungen in `sw.js` die `VERSION` hochzählen, damit das iPad die neue Version lädt.
