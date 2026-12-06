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

## Aufs iPad bringen

1. Die GitHub-Pages-Adresse in Safari öffnen.
2. Teilen-Symbol → „Zum Home-Bildschirm“.

## Entwicklung

Reines HTML, CSS und JavaScript ohne Build-Schritt.

- Lokal starten: `python3 -m http.server` im Ordner, dann `http://localhost:8000` öffnen
- Tests der Spiellogik: `npm test` (Node 20+)
- Nach Änderungen in `sw.js` die `VERSION` hochzählen, damit das iPad die neue Version lädt.
