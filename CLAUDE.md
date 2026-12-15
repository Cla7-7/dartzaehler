# CLAUDE.md – Dartzähler

**Sicherheitsstufe: Stufe 1 vom Nutzer am 15.12.2026 widerrufen.** Claude bringt nichts selbst auf `main`. Jede Änderung kommt als Pull Request, der Nutzer gibt den Merge per Entscheidungskarte frei.

Daten: Alles bleibt lokal auf dem Gerät, es gibt keinen Server und keine Datenbank.

Zu Beginn jeder Sitzung `STAND.md` lesen. `BACKLOG.md` nur bei neuen Ideen.

## Stack
- Reines HTML/CSS/JavaScript (ES-Module), kein Build-Schritt, PWA mit Service Worker.
- Hosting: GitHub Pages aus `main`, Adresse https://cla7-7.github.io/dartzaehler/ (CDN cached ca. 10 Minuten).
- Kamera-Kopplung: PeerJS (`vendor/peerjs.min.js`), öffentlicher Server 0.peerjs.com nur für den Verbindungsaufbau; auf demselben Gerät BroadcastChannel.
- Daten: localStorage (Spiele, Spieler, Statistik), IndexedDB (Trainingsbeispiele). Backup als Datei.

## Befehle
- Tests: `npm test` (Node 20+, `node --test`). Gepusht wird nur bei grünen Tests; jeder gefundene Fehler bekommt einen Test.
- Lokal starten: `python3 -m http.server 8123`, dann `http://localhost:8123`.
- End-to-End: Playwright mit Fake-Kamera (`--use-file-for-fake-video-capture=<datei>.y4m`; `.mjpeg` geht nicht).

## Code-Regeln
- Bei jeder Änderung `VERSION` in `sw.js` und `?v=N` in `index.html` und `camera.html` hochzählen, neue Dateien in `FILES` in `sw.js` eintragen. Sonst lädt das iPad die alte Version.
- Oberfläche und Texte auf Deutsch, hell und schlicht, große Tasten (iPad quer am Ständer).
- `app.js` zeichnet bei jedem Tipp neu (`render()`); Overlays, die das überleben müssen (Markieren, Kalibrieren), hängen eigenständig am `body`.
- Keine Fotos oder Videos vom Board des Nutzers ins Repo (Repo ist öffentlich).
- Fragen an den Nutzer als Entscheidungskarten mit Empfehlung, eine nach der anderen.

## Wer macht was
- Claude: Code, Tests, Pull Request, `STAND.md` im selben Push aktualisieren.
- Nutzer: Merge freigeben, live testen auf iPad und iPhone, Trainingsdaten sammeln und als ZIP hochladen. Am Handy nicht bei GitHub angemeldet.
