# Projektstand bis 15.12.2026 (Archiv)

Die folgenden Notizen stammen aus dem Claude-Projekt und werden nicht mehr gepflegt. Aktuell ist `STAND.md`.

## Dartzähler fürs iPad – Entscheidungen
- Zielgerät: iPad, als Web-App (PWA, Safari, Home-Bildschirm, offline).
- Vorliebe: Fragen/Alternativen als anklickbare Entscheidungskarten stellen.
- Spielmodi: 501 / 301 (Double-Out oder Single-Out). Seit 06.12. zusätzlich Cut Throat (Logik in cricket.js, eigene Profil-Statistik stats.ct mit Spielen/Siegen/MPR), PR 1 gemergt. Merge per Entscheidungskarte anbieten (am Handy nicht bei GitHub angemeldet).
- Eingabe: jeder Dart einzeln (Single/Double/Triple + Zahl). Single = nur Zahl tippen; Double/Triple = erst D oder T, dann Zahl; springt danach auf Single zurück. Zahlentasten 1–20 (2 Reihen à 10), 25 und Bull 50 (Bull zählt als Double, Triple gesperrt), Kein Treffer, Rückgängig. Spielerwechsel nach dem 3. Dart bzw. sofort bei Bust/Checkout, Aufnahme-Summe kurz einblenden.
- Spieler: 1 bis 4. MVP: nur einzelne Spiele (Legs/Sets später).
- Checkout-Vorschläge ab Rest 170 (bei Double-Out).
- Statistik: Live-3-Dart-Average; für angelegte Spieler gespeichert: Spiele, Siege, Average, höchste Aufnahme, 180er/140+/100+, höchstes Finish, Checkout-Quote.
- Speicherung: lokal auf dem iPad + Export/Import als Backup-Datei. Kein Server.
- Korrektur: Undo beliebig weit + einzelnen Dart antippen und ändern; App rechnet alles danach neu.
- Layout: Querformat (iPad am Ständer neben dem Board), große Tasten, kompakte Spielerkarten. Look hell und schlicht. Ton: stumm.
- Tipp-Feedback (08.12., PR 2, Version 8): Taste schrumpft beim Aufsetzen, leuchtet kurz rot auf, neuer Dart springt rot in sein Feld.
- Starter: Reihenfolge beim Start festlegen, bei "Nochmal spielen" rotiert der Starter.
- Hosting: GitHub Pages, Repo Cla7-7/dartzaehler, live seit 05.12.
- Updates: bei jeder Änderung VERSION in sw.js und ?v=N hochzählen (iPad-Cache, Pages-CDN cached 10 min).
- Technik: reines HTML/CSS/JS (ES-Module, kein Build), PWA mit Service Worker, Tests mit node --test.

## Dart-Kamera (Auto-Scoring), seit 15.12.2026
- Ziel: eigener Gebrauch. iPhone filmt Board, iPad zählt.
- Board mit schwarzem Surround, Wandlampe darüber (Schatten nach unten). Fotos und Videos vom Board nicht ins öffentliche Repo.
- Ansatz ohne KI-Modell: Bildvergleich vor/nach Wurf (RGB), Schattenfilter, Spitze = Ende entgegen der Dart-Richtung (aus der Homographie berechnet). Kalibrierung: 4 Drahtkreuzungen am äußeren Double-Rand (5/20, 13/6, 17/3, 8/11).
- Kopplung: 4-stelliger Code, PeerJS (öffentlicher Server 0.peerjs.com nur zur Vermittlung), gleiches Gerät per BroadcastChannel. Nur auf echten Geräten testbar.
- Tests: Graubild am echten Foto 54 %, Farbe + Richtung 90 %, mit Schatten 83 %. E2E mit Playwright + Fake-Kamera (.y4m).
- Echte Videos (15.12., 720p, 21 Darts, schwarze Darts): anfangs 8/21, nach Verbesserungen 13/21. Fehler fast nur Nachbarfelder am Draht.
- Ziel (15.12.): EIN Handy, schnell aufstellen, Kalibrierung in 1–2 Schritten, robust bei normalem Licht, auch an fremden Boards. Plan: Bildvergleich als Auslöser + kleines YOLO-Netz für die Spitze (ONNX Runtime Web), vortrainiert (cyclefive/dart-tip) plus eigenes Nachtraining.
- cyclefive/dart-tip erkennt die eigene Ansicht praktisch nicht. DeepDarts-Daten (3,35 GB, IEEE-Login) zurückgestellt.
- 15.12.: Trainingsmodus live (Version 10). Erstes Nachtraining mit 17 schwach gelabelten Beispielen: mAP50 0,2, mehr echte Daten nötig.
