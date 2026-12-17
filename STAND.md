# Stand Dartzähler – 17.12.2026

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
- Knappe Darts nachfragen statt raten: liegt die Spitze am Draht oder findet das Netz keine Spitze, zeigt das iPad die möglichen Felder als Tasten. Ziel: nie falsch zählen, lieber kurz fragen.
- Kalibrierung automatisch mit den Netzen von dartscribe (`models/`, AGPL-3.0, nur ONNX), 4-Punkt-Kalibrierung bleibt als Rückfall: an Fabians Fotos und Videos 79–81 von 81 Punkten, ca. 1,3 mm Restfehler.

- Fremde Caller-Stimmen (z. B. Russ Bray) nur als eigenes Soundpaket, das Fabian selbst lädt und das lokal bleibt: keine fremden Server zur Laufzeit, keine Weitergabe ungeklärter Aufnahmen über das öffentliche Repo.

## Offene To-dos (Nutzer)
1. Weitere Trainingsdaten mit Version 13 sammeln (erst dann lässt sich die Erkennung an echten Würfen nachrechnen).
2. Projekt-Anweisung auf „Lies zuerst STAND.md und CLAUDE.md im Repo Cla7-7/dartzaehler.“ setzen.

## Live-Tests offen
- Version 41: Markieren pro Aufnahme (ein Board-Bild, Darts 1–3 nummeriert, geworfene Zahl groß rechts). Öffnet es erst nach der Aufnahme? Passt die Zuordnung bei von Hand nachgetragenen Darts und nach Nachfragen?
- Version 42: Wie oft pausiert die Kamera im Spiel (Meldung „Lage unverändert“ statt „Neu kalibriert“)? Danach Export auswerten, `summary.py` zeigt die Kamera-Ereignisse.
- Version 40: Taste „Training exportieren (N)“ oben im laufenden Spiel, danach Löschfrage; am Spielende nur noch die Bilder seit diesem Export.
- Version 39: Sucht die Kamera nach Verdecken von selbst weiter? Startet sie nach Hängern neu? „Problem melden“ beim Markieren.
- Version 37: Findet die Kamera das Board, wenn das Handy weit weg steht (z. B. Sofa), und zoomt dann heran?
- Version 36: Liefert das iPhone 4K (Rechenzeit, Wärme)? Zoomt Auto-Zoom jetzt weiter als 1,2x? Zeigt das iPad beim Kalibrieren das Board groß, passen die Tipps?
- Eigene Ansage aufnehmen (Version 30) am iPad: Mikrofon-Freigabe, Qualität, Pausen beim Zusammensetzen („Triple“ + „20“).
- Eigenes Soundpaket (Version 27) auf dem iPad: ZIP über die Dateien-App wählen, Ton nach erstem Tipp, Pausen zwischen den Clips.
- Version 25: ganzes Board beim Markieren, Zoom mit zwei Fingern, Ablauf am Spielende (markieren, exportieren oder überspringen).
- Startseite https://cla7-7.github.io/dartzaehler/start.html und Versionsanzeige (Version 24) auf iPad und iPhone.
- Übersehene/korrigierte Darts als Trainingsbeispiel (Version 23) auf echten Geräten.
- Sprachansage (Version 20) auf dem iPad: welche Stimme gefällt (Premium/Erweitert laden)? Kommt die Ansage bei Kamera-Darts auch ohne vorherigen Tipp (iOS braucht einmal einen Tipp nach dem Laden)?
- Nachfrage-Tasten (Version 17) im echten Spiel: wie oft wird gefragt, wurde trotzdem falsch gezählt?
- KI-Spitzenerkennung auf dem iPhone: Ladezeit (ca. 25 MB beim ersten Mal) und Rechenzeit pro Dart.
- Erster Export (15.12., 23 Würfe, 1080p): Kamera 13/21 richtig. Bei 6 von 8 Fehlern liegt der Vorschlag 35–90 px (Video) hinter der echten Spitze, Richtung zum Kamera-fernen Ende: Spitzensuche läuft zu weit. Export liegt in den Projektdateien unter dartzaehler/training/. Verbindung iPhone ↔ iPad und Trainingsmodus funktionieren damit auf echten Geräten.
- Kalibrierung am iPad mit echtem Standbild vom iPhone.
- Auto-Zoom und Lagekontrolle (Version 21): Zoomt Safari am iPhone wirklich? Handy kurz in die Hand nehmen und wieder hinstellen.
- Automatische Kalibrierung (Version 15) in Safari auf dem iPhone: Ladezeit beim ersten Mal (ca. 32 MB), Rechenzeit, Ergebnis.
- „Ganzes Board“, Vorher/Nachher-Bilder und zwei Handys gleichzeitig (Version 14) auf echten Geräten.

## Ausgewertete Exporte
Neue Exporte nur ab dem letzten Stand auswerten (spart Rechenzeit und Tokens):
`python3 tools/summary.py <ordner> --since=ZEIT`, bei Bedarf `python3 tools/replay.py <ordner> --since=ZEIT`.
Bilder nur für wenige Fehlerfälle ansehen.

Kennzahlen je Export als eine Zeile in `docs/auswertungen.csv` (letzte Spalte `since_bis` ist der nächste `--since`-Wert). Modellverlauf: `python3 tools/modeltest.py <ordner-mit-entpackten-exporten> [netz.onnx]` misst das Spitzen-Netz am festen Testsatz `docs/testsatz.json` (39 markierte Darts vom 16.12.), Ergebnis als Zeile in `docs/modelltests.csv`. Ab Version 28 auch Accuracy/Recall im Spiel. Exporte enthalten ab Version 26 `camVersion`, `appVersion` und `model`. Ausgewertete ZIPs verschiebt Claude auf Fabians Mac in den Unterordner „ausgewertet“.

## Letzte Änderungen
- 17.12. Spitzen markieren pro Aufnahme (Fabians Wunsch, Variante A): Statt Dart für Dart zeigt das iPad nach der Aufnahme ein Board-Bild mit allen Darts nummeriert (1, 2, 3), rechts groß „Dart 2 von 3 · 5“ mit Herkunft (Kamera erkannt / von Hand / Kamera sah X, gezählt Y) und die Liste. Von Hand eingetragene Darts öffnen nicht mehr sofort, sondern mit ihrer Aufnahme. „Ausschnitt“ zeigt den Kamera-Ausschnitt des aktiven Darts; gespeichert wird wie bisher der Ausschnitt, wenn die Spitze darin liegt, sonst das Board-Bild. Zuordnung über `cameraDarts`/`handDarts` und `locateDart` (review.js). Neuer Test `tests/syntax.test.js` prüft, dass jedes Modul übersetzbar ist (doppelter Name wäre fast live gegangen) (Version 41).
- 17.12. Rückschritt Version 40 untersucht (Exporte 13:55/20:25 mit V37, 20:37/21:14 mit V40, per Skript): Der Erkennungsweg (Bildvergleich, Netz, Nachfrage) ist von V37 bis V40 unverändert. Unterschied ist der Aufbau: Board mit V40 ca. 30 % kleiner im Bild (Double-Ring 646 statt 780–930 Videopixel, oben rechts im Hochkant-Bild), das Netz fand die Spitze nur noch bei gut der Hälfte der Darts und lag oft 4–7 cm daneben (anderer Dart). Neukalibrierungen gab es mit V37 ähnlich oft (5 in 30 min) wie mit V40 (6 in 34 min), immer an derselben Stelle (Fehlalarme); 11 von 25 übersehenen V40-Darts fielen in die 90 s danach. Änderungen (Version 42): Netz-Ausschnitt richtet sich nach der Board-Größe (2,2 x Double-Ring-Durchmesser statt fester Anteil am Video; nachgerechnet V40 20 → 29 von 101 Spitzen, V37 unverändert), damit es bei jeder Handy-Position gleich aussieht. Findet eine Neukalibrierung das Board an derselben Stelle (≤ 1 % des Durchmessers), läuft die Erkennung einfach weiter, statt neu zu starten. Wächter vorsichtiger: Lebenszeichen auch über neue Videobilder und Pixel, erst nach 15 s still `play()`, dann Neustart, danach mit alter Kalibrierung weiter, wenn das Board noch passt. Kamera-Ereignisse (pause mit Grund, kalibriert, weiter, nicht-gefunden) stehen im Export bei `cameraDarts` (`event`), `tools/summary.py` zählt sie. Hauptbaustelle bleibt das Netz bei steiler Sicht: Nachtraining mit den ~330 markierten Darts als Nächstes.
- 17.12. Exporte 13:55, 20:25 (Version 37) und 20:37, 21:14 (Version 40) ausgewertet (`docs/auswertungen.csv`). Version 37: Recall 58/62, automatisch richtig 20/62, mit Nachfrage 53/62. Version 40: Recall 103/128, automatisch richtig 6/128, mit Nachfrage 77/128, Nachfrage bei 90 von 103 gefundenen Darts (19 ohne richtige Taste), 7 still falsch, 5–7 Kalibrierungen pro Spiel. Verdacht auf Rückschritt seit Version 38–40 (oder anderer Aufbau/Licht), vor Nachtraining prüfen. Markierte Darts seit Start mit tip640 ca. 330 (davon 190 neu am 17.12.), Schwelle fürs Nachtraining erreicht.
- 17.12. Training mitten im Spiel exportieren (Fabians Wunsch): Sobald neue markierte Trainingsbilder da sind, zeigt das Spiel oben „Training exportieren (N)“. Exportiert nur die neuen Bilder, danach wie immer die Frage, ob sie vom iPad gelöscht werden sollen; das Spiel läuft weiter. Am Spielende kommen nur die Bilder seit diesem Export (Version 40).
- 17.12. Kamera hängt nicht mehr fest (Fabians Fotos: jemand vor dem Board, altes Gitter blieb stehen, kein neues Bild): Findet die Kamera das Board nicht, sucht sie selbst weiter (nach 5, 5, 10, 15, dann alle 30 s) und sagt, dass das Gitter die alte Kalibrierung ist; antippen am Handy stoppt das. Wächter: steht das Kamerabild länger als 8 s still oder ist die Kamera beendet, startet sie neu und kalibriert sich neu. Zwischen den Netz-Läufen der Kalibrierung kurz Luft für Nachrichten vom iPad. Beim Markieren „Problem melden“: Tasten (Kamera hing, Falsches oder altes Bild, Dart nicht zu sehen) und Freitext, steht im Export als `note`, `tools/summary.py` listet sie (beim Training auslassen) (Version 39).
- 17.12. Nach jedem Export Löschen anbieten: Auch wenn das Teilen-Fenster abbricht oder das Speichern fehlschlägt, fragt das iPad jetzt (mit Hinweis, erst zu prüfen, ob die ZIP angekommen ist). Lässt iOS das Teilen nicht zu (Packen dauerte zu lange), wird normal heruntergeladen. Fehler beim Packen erscheinen als Meldung. Nachträglich löschen: Kamera-Fenster, Kasten Trainingsmodus, „Löschen“ (Version 38).
- 17.12. Board auch weit weg finden (Fabians Foto: Handy auf dem Sofa, Board klein im Bild, „Bull nicht gefunden“): Auto-Kalibrierung sucht erst grob im ganzen Bild, dann im Quadrat ums Board in voller Auflösung (`refineRegion`); findet sie gar nichts, sucht sie Quadrate entlang der langen Bildseite ab (`searchTiles`). Danach zoomt Auto-Zoom wie bisher heran. Nachgestellt mit Fabians Board klein in einem 4K- und einem 1080p-Bild: vorher „Bull nicht gefunden“, jetzt 64 bzw. 45 Punkte, 1,6 bzw. 2,3 mm (Version 37).
- 17.12. Zoom und Kalibrierbild nach Fabians Fotos (Board klein oben im Hochkant-Bild, Auto-Zoom blieb bei 1,2x): Kamera fordert 4K an (mehr Pixel im Board-Ausschnitt, falls das iPhone es liefert), Auto-Zoom misst am Zahlenring (200 mm, 2 % Rand) statt 220 mm/5 %, Surround darf angeschnitten sein. Das iPad bekommt zum Kalibrieren denselben Ausschnitt ums Board wie die Erkennung (`boardCrop`), Taste „Ganzes Bild“ als Rückfall. Unter dem Bild freiwillige Tipps zur Handy-Position (`placementHints`: klein, nicht mittig, sehr schräg); die Erkennung muss weiterhin ohne sie klappen (Version 36).
- 17.12. Taste „⌂ Startseite“ oben in der Zähler-Übersicht führt zurück zu `start.html` (Kamera oder Zähler wählen) (Version 35).
- 17.12. Alte Darts nicht mehr verwechseln: In der Ruhezeit sucht das Netz einmal alle Spitzen auf dem Board (`allTipsNet`), beim nächsten Wurf scheiden diese aus (≤10 px). Anlass: Fehler in Fabians Exporten liegen 2–11 cm daneben, mehrfach genau auf einem älteren Dart. Schneller ansagen: Netz sicher und weit vom Draht -> ein Bild statt drei. Nach dem Export fragt das iPad, ob die Bilder gelöscht werden sollen (Speicher) (Version 34).
- 16.12. Zwei Kameras im Training (`pair.js`): Bilder beider Kameras zum selben Dart werden zusammengeführt (1,5 s Fenster). Gleiches Feld, keine Nachfrage, Spitzen höchstens 6 mm auseinander: Wurf wird ohne Markieren gespeichert (`labelSource: zwei-kameras`, Spitze = Mittel beider). Sonst einmal markieren, die zweite Ansicht wird über die Board-Ebene umgerechnet (`übertragen`). Ziel: 8–10 Spiele für ~500 Trainingsbilder (Version 33).
- 16.12. Nachfrage mit bis zu drei Tasten: drittes Feld, wenn es mindestens 5 % der Umgebung der Spitze ausmacht, bei „Spitze nicht sicher“ immer (`pickChoices` in ask.js). Anlass: in Fabians Spielen fehlte bei 6 von 22 Nachfragen das richtige Feld unter zwei Tasten (Version 32).
- 16.12. `tools/summary.py` trennt im Spiel: automatisch richtig, richtig mit Nachfrage-Taste, Recall, Nachfrage-Quote, still falsch gezählt. Erste echte Spiele mit Version 31 (51 Darts): Recall 100 %, automatisch richtig 51 %, mit Nachfrage 82 %, still falsch 3; Fehler fast nur oben (20/1/5).
- 16.12. Fehler behoben: seit Version 29 fehlte in `camera.js` die Konstante `NET_FRAMES`, die Kamera brach bei jedem Dart ab und meldete keinen einzigen mehr. Neuer Test `tests/constants.test.js` prüft, dass jede verwendete GROSS_KONSTANTE definiert ist (Version 31).
- 16.12. Eigene Ansage aufnehmen (`recorder.js`): Fenster „Ansage“ → „Selbst aufnehmen“, 29 Pflicht-Aufnahmen (1–20, 25, Bull, Double, Triple, Daneben, Gesamt, Überworfen, Spiel gewonnen, Game on), Summen 21–100 freiwillig; Stille wird abgeschnitten, WAV 22 kHz lokal, Export als ZIP. Summen über 100 werden aus „100“ + Rest zusammengesetzt, auch bei geladenen Paketen. Geschütztes Caller-Paket (`packs/caller-1.bin`, AES-verschlüsselt, Passwort nur bei Fabian, nie ins Repo): „Geschütztes Paket laden“ im Fenster „Ansage“; Pakete nur mit Summen sagen jeden Dart als Punkte an, Daneben/Bust als „0“ (Version 30).
- 16.12. Kurze Flecken (oft nur das Flight sichtbar, v. a. oben bei 20/5/1/12) werden nicht mehr verworfen: das Netz sucht die Spitze bis ca. eine Dart-Länge entfernt in der Richtung, die die Kalibrierung für diese Stelle erwartet (gilt für jede Handy-Position). Spitzen schon steckender Darts werden ausgelassen, Netz-Sicherheit unter 0,3 führt zur Nachfrage. Nachgerechnet an den Exporten vom 16.12.: statt 13 von 35 nur noch 2 nicht erkannt (Version 29).
- 16.12. Export enthält alle Kamera-Darts im Spiel (`cameraDarts`: Zeit, Feld, nachgefragt), `tools/summary.py` berechnet daraus Accuracy und Recall im Spiel mit 95-%-Konfidenzintervall (Version 28). Noch nicht erfasst: Phantom-Darts (False Positives), die per Rückgängig entfernt werden.
- 16.12. Eigenes Soundpaket: im Fenster „Ansage“ ZIP oder Sounddateien wählen (Namen wie Tools for Autodarts: 180, t20, d16, bull, outside, busted, gameshot, gameon), nur lokal in IndexedDB, fehlende Ansagen spricht die Computerstimme (`sounds.js`, Version 27). Keine Sounddateien ins Repo.
- 16.12. Trainingsbeispiele merken sich Kamera-/App-Version und Netz (Version 26); fester Testsatz und `tools/modeltest.py` für den Modellverlauf (Start: tip640 35/39).
- 16.12. Auswertungs-Verlauf als `docs/auswertungen.csv` statt Tabelle; Export 13:29 ausgewertet.
- 16.12. Auswertung sparsam: `tools/summary.py` fasst einen Export kurz zusammen, `--since` (auch in `replay.py`) nimmt nur neue Würfe; Liste „Ausgewertete Exporte“ oben.
- 16.12. Markieren: Board-Bild zeigt den ganzen Erkennungsausschnitt (war oben abgeschnitten), Zoom mit zwei Fingern. Spielende: offene Spitzen werden zum Markieren geöffnet, dann Export nur der neuen Bilder; „Nochmal spielen“/„Neues Spiel“ erst nach Export oder „Überspringen“ (Version 25).
- 16.12. Version sichtbar: Zähler, Kamera-Seite und Startseite zeigen unten rechts klein „Version N“ (aus dem geladenen `?v=N`, `version.js`). Neue Startseite `start.html`: „Dieses Gerät ist die Kamera“ oder „Dieses Gerät zeigt die Zahlen“; Test prüft, dass alle `?v=` zu `sw.js` passen (Version 24).
- 16.12. Übersehene und korrigierte Darts werden Trainingsdaten: trägt man bei laufender Kamera einen Dart von Hand ein oder ändert einen Kamera-Dart, schickt das Handy ein Bild vom ganzen Board (plus Vorher/Nachher), die Spitze wird am iPad markiert. Im Export `manual: übersehen|korrigiert`, `cameraLabel`, `replay.known` (schon erkannte Darts). Am Spielende Hinweis „N neue Trainingsbilder, noch nicht exportiert“ mit Export-Taste (Version 23).
- 16.12. Auto-Zoom misst nach jedem Schritt nach und geht zurück, wenn das Board angeschnitten ist (bei Fabian 5,0x mit abgeschnittener rechter Seite); Rand jetzt 220 mm um die Mitte (Version 22).
- 16.12. Auto-Zoom: nach dem Finden des Boards zoomt die Kamera heran (falls Safari Zoom erlaubt) und kalibriert neu. Lagekontrolle: wird das Handy bewegt, pausiert das Zählen und die Kamera kalibriert sich selbst neu; beim Start wird immer neu kalibriert (Version 21).
- 16.12. Ansage nach Fabians Test: Summe als „Gesamt 140“ mit kurzer Pause; Fenster „Ansage“ mit Stimmenwahl (Premium/Erweitert zuerst), Tempo und Probe (Version 20).
- 16.12. Sprachansage: iPad sagt jeden Dart an („Tripel 20“), am Ende der Aufnahme die Summe, „Überworfen“ und den Sieger. Taste „Ansage“ oben im Spiel schaltet Alle / Nur Kamera / Aus (`speech.js`, Version 19).
- 16.12. Nach der automatischen Kalibrierung zeigt das iPad das Standbild mit gelbem Gitter zum Nachsehen („Passt“ oder Punkte verschieben) (Version 18).
- 16.12. Nachfrage bei knappen Darts: Kamera prüft, welche Felder im Umkreis der Spitze liegen (Perspektive eingerechnet), Netz wertet 3 Bilder nach dem Einschlag aus. Bei Draht oder ohne Netz-Spitze fragt das iPad mit großen Tasten, „Anderes Feld eintippen“ für den Rest. Fabians Videos: 3 Nachfragen, kein Feld falsch gezählt (Version 17).
- 16.12. KI-Spitzenerkennung: Bildvergleich findet den neuen Dart, dartscribe-Netz (models/tip640.onnx) die Spitze im 640er Ausschnitt; ohne Netz wie bisher. Browser-Test mit Fabians Videos 16/21 statt 13/21 (Version 16).
- 16.12. Automatische Kalibrierung: Kamera findet Bull und Drahtkreuzungen (dartscribe, ONNX Runtime Web) und kalibriert sich nach dem Start selbst; am iPad „Automatisch kalibrieren“ oder „Von Hand“ (Version 15).
- 16.12. Zwei Handys gleichzeitig im Trainingsmodus: jede Kamera hat eine Kennung, die erste zählt im Spiel, weitere liefern nur Trainingsbilder; Kalibrierung am iPad pro Kamera (Version 14).
- 15.12. Training speichert Bilder vor/nach jedem Wurf; `tools/replay.py` rechnet die Erkennung damit nach (Version 13).
- 15.12. Markieren: „Ganzes Board“, wenn der Ausschnitt den Dart verfehlt; Kalibrier-Fenster am iPad schließt, wenn am iPhone kalibriert wurde (Version 12).
- 15.12. Stufe 1 widerrufen, wieder Pull Request mit Freigabe.
- 15.12. Projekt auf STAND/BACKLOG/CLAUDE.md umgestellt, alter Projektstand unter `docs/archiv/`.
- 15.12. Kalibrierung und Training vom iPad aus steuerbar (Version 11, PR 4).
- 15.12. Trainingsmodus: Ausschnitte ans iPad, Spitze markieren, ZIP-Export (Version 10).
- 15.12. Dart-Kamera (`camera.html`): Bildvergleich, Schattenfilter, Kopplung per Code.
- 08.12. Tipp-Feedback: Taste leuchtet auf, neuer Dart springt ins Feld (Version 8).
- 06.12. Cut Throat mit eigener Statistik.
- 05.12. MVP live auf GitHub Pages.
