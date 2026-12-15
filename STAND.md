# Stand Dartzähler – 15.12.2026

## Ziel & Sicherheitsstufe
Dartzähler fürs iPad als Web-App (eigener Gebrauch, auch bei Freunden an deren Boards). Ein iPhone filmt das Board und trägt Treffer automatisch ein. Stufe 1 widerrufen: Änderungen nur per Pull Request mit Freigabe (siehe `CLAUDE.md`).

## Stack
HTML/CSS/JS ohne Build, PWA, GitHub Pages (https://cla7-7.github.io/dartzaehler/), Daten nur lokal, Kamera-Kopplung per PeerJS.

## Entscheidungen
- 501/301 (Double-/Single-Out) und Cut Throat, 1–4 Spieler: deckt das eigene Spiel ab.
- Jeder Dart einzeln eingeben, jeder Dart korrigierbar: am genauesten, Statistik pro Dart.
- Daten nur auf dem Gerät plus Backup-Datei: kein Server, keine Kosten.
- Kamera: nur EIN Handy, angelehnt, ohne Halterung: so muss es auch bei Freunden gehen.
- Treffer per Bildvergleich, Spitze später per kleinem KI-Modell: Bildvergleich allein trifft am Draht oft das Nachbarfeld (13/21 im Video).
- Trainingsdaten live beim Spielen sammeln, Spitze am iPad markieren: kein Filmen und Notieren nötig.
- Kamera wird vom iPad aus bedient (Kalibrierung, Training): das Handy lehnt an und soll nicht angefasst werden.

## Offene To-dos (Nutzer)
1. Projekt-Anweisung auf „Lies zuerst STAND.md und CLAUDE.md im Repo Cla7-7/dartzaehler.“ setzen.
2. Trainingsdaten sammeln: 60–100 Darts markieren, im Kamera-Fenster exportieren, ZIP im Chat hochladen.

## Live-Tests offen
- Verbindung iPhone ↔ iPad über das Internet (PeerJS) auf echten Geräten.
- Kalibrierung am iPad mit echtem Standbild vom iPhone.
- Trainingsmodus mit echten Würfen (Ausschnitte kommen an, Korrektur im Spiel).

## Letzte Änderungen
- 15.12. Markieren: „Ganzes Board“, wenn der Ausschnitt den Dart verfehlt; Kalibrier-Fenster am iPad schließt, wenn am iPhone kalibriert wurde (Version 12).
- 15.12. Stufe 1 widerrufen, wieder Pull Request mit Freigabe.
- 15.12. Projekt auf STAND/BACKLOG/CLAUDE.md umgestellt, alter Projektstand unter `docs/archiv/`.
- 15.12. Kalibrierung und Training vom iPad aus steuerbar (Version 11, PR 4).
- 15.12. Trainingsmodus: Ausschnitte ans iPad, Spitze markieren, ZIP-Export (Version 10).
- 15.12. Dart-Kamera (`camera.html`): Bildvergleich, Schattenfilter, Kopplung per Code.
- 08.12. Tipp-Feedback: Taste leuchtet auf, neuer Dart springt ins Feld (Version 8).
- 06.12. Cut Throat mit eigener Statistik.
- 05.12. MVP live auf GitHub Pages.
