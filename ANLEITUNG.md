# Törn-Logbuch: Einrichtung in ca. 45 Minuten

Du brauchst: einen PC oder Laptop (für die Einrichtung), ein Google-Konto, ein GitHub-Konto und ein Android-Handy zum Testen. Alles kostenlos.

Inhalt dieses Pakets:
- `app/` – die fertige App (diese Dateien lädst du zu GitHub hoch)
- `firestore.rules` – Zugriffsregeln für die Datenbank (kommen in Firebase)
- `ANLEITUNG.md` – diese Anleitung

## Teil 1: Firebase (die gemeinsame Datenbank)

1. Öffne https://console.firebase.google.com und melde dich mit deinem Google-Konto an.
2. **Projekt hinzufügen** → Name z. B. `toern-log` → Google Analytics **ausschalten** → Projekt erstellen.
3. Plan: Es bleibt beim kostenlosen **Spark-Plan**. Gib **keine** Zahlungsmethode an.
4. Links im Menü **Build → Authentication** → „Get started“ → Reiter **Sign-in method** → **Anonym** → aktivieren → Speichern.
5. Links **Build → Firestore Database** → **Datenbank erstellen**:
   - Edition: **Standard**
   - Standort: eine **europäische Region** (z. B. Frankfurt, `europe-west3`, oder „eur3 Europe“)
   - Modus: **Im Produktionsmodus starten**
6. In Firestore den Reiter **Regeln** öffnen, den gesamten Inhalt durch den Inhalt der Datei `firestore.rules` ersetzen und auf **Veröffentlichen** klicken.
7. Zahnrad neben „Projektübersicht“ → **Projekteinstellungen** → ganz unten **Meine Apps** → Symbol **`</>` (Web)** → App-Name `toern-log` → **„Firebase Hosting“ nicht anhaken** → Registrieren.
8. Du siehst einen Block `const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", ... }`. **Diesen Block brauchst du in Teil 3.** (Die Werte sind keine Geheimnisse; der Schutz kommt von den Regeln und dem Crew-Code.)

## Teil 2: GitHub (die Webseite)

1. Auf https://github.com einloggen → oben rechts **+** → **New repository**.
2. Repository name: `toern-log` · **Public** · „Add a README file“ anhaken → **Create repository**.
3. **Add file → Upload files** → entpacke das ZIP auf dem PC, ziehe **alle Dateien aus dem Ordner `app/`** (nicht den Ordner selbst) in das Fenster:
   `index.html`, `app.js`, `app.css`, `config.js`, `sw.js`, `manifest.webmanifest` und die drei `icon-…png`.
4. **Commit changes** klicken.
5. **Settings → Pages** → Source: **Deploy from a branch** → Branch **main**, Ordner **/(root)** → **Save**.
6. Nach 1–2 Minuten steht oben auf der Pages-Seite die Adresse: `https://DEIN-GITHUB-NAME.github.io/toern-log/`

## Teil 3: Firebase-Werte eintragen

1. In deinem Repository auf die Datei **`config.js`** klicken → Stift-Symbol (Edit).
2. Ersetze die Werte `HIER-EINTRAGEN` für `apiKey`, `authDomain`, `projectId` und `appId` durch die Werte aus dem Firebase-Block aus Teil 1, Schritt 8. Du kannst auch `storageBucket` und `messagingSenderId` einfügen, nötig sind sie nicht. Die Anführungszeichen bleiben.
3. **Commit changes**.
4. Öffne die App-Adresse. Wenn sie noch das alte Setup zeigt: Seite zweimal neu laden (die App merkt sich Dateien für den Offline-Betrieb und holt Änderungen beim zweiten Laden).

## Teil 4: Auf dem Handy

1. Öffne die Adresse in **Chrome** auf dem Android-Handy.
2. Beim ersten Start: deinen Namen eintragen und **„Zufälligen Code erzeugen“** tippen. Das ist euer **Crew-Code**. Schreibe ihn auf und gib ihn nur der Crew (z. B. per Messenger). Er lässt sich nicht wiederherstellen.
3. Die anderen öffnen dieselbe Adresse und tragen **denselben Code** ein, jeder mit eigenem Namen.
4. Chrome-Menü (⋮) → **App installieren** (oder „Zum Startbildschirm hinzufügen“). Danach startet die App wie eine normale App.
5. Beim ersten Tippen auf „📡 GPS“ fragt das Handy nach dem Standort: **„Beim Verwenden der App“** (oder „Genau“) erlauben.

iPhone: Safari → Teilen-Symbol → „Zum Home-Bildschirm“. Dann gilt dasselbe. Auf dem iPhone gibt es keine Vibration beim Alarm, und die Bildschirmsperre muss verlängert werden, wenn „🔆 Wach“ nicht greift.

## Teil 5: Vor dem Törn unbedingt testen

- [ ] Zwei Handys mit demselben Crew-Code: Eintrag auf Handy 1 erscheint auf Handy 2 (mit Internet).
- [ ] **Flugmodus** an, Eintrag machen, Flugmodus aus: Der Eintrag erscheint nach kurzer Zeit auf dem anderen Handy.
- [ ] Die App **einmal mit Internet geöffnet** haben, bevor ihr offline geht. Danach startet sie auch ohne Netz.
- [ ] Draußen: „📡 GPS“ einschalten. Position und Genauigkeit erscheinen. „⏺ Track“ aufzeichnen, ein paar Minuten gehen, Route auf der Karte prüfen.
- [ ] **Ankeralarm** an Land testen: Ankerpunkt setzen, Radius 20 m, 30 m weggehen. Ton laut? Handy am Ladekabel, Bildschirm an?
- [ ] Karte: Die Gebiete, die ihr braucht, **mit WLAN** vorher einmal ansehen (verschieben und zoomen). Angesehene Kacheln merkt sich die App für offline. Zeigt sich die Seezeichen-Ebene offline nicht, merkt die App sie nicht, die Grundkarte aber schon.
- [ ] Auf der Karte „⟳ Häfen“ tippen (Internet nötig). Die Daten werden gespeichert und sind danach auch offline da.

## Wichtige Grenzen

- GPS und Ankeralarm laufen **nur bei geöffneter App** mit eingeschaltetem Bildschirm. Es gibt kein Hintergrund-Tracking.
- Der Ankeralarm ersetzt **keine Ankerwache**. Handy mit Ladekabel, Ton laut, nicht auf „Stumm“.
- Hafen- und Buchtdaten stammen aus **OpenStreetMap/OpenSeaMap** (von Freiwilligen gepflegt) und können falsch oder veraltet sein. Immer mit Hafenhandbuch, amtlichen Seekarten und den Hinweisen der Charterbasis abgleichen.
- Der erste Start braucht **Internet** (Anmeldung bei Firebase). Danach funktioniert die App offline weiter.
- Der Crew-Code ist der einzige Schutz. Nicht öffentlich posten. Wird er bekannt, bitte ein neues Firebase-Projekt oder einen neuen Code verwenden. Keine Notfallkontakte oder sensible Daten in Notizfelder schreiben.
- Kostenlose Firebase-Grenzen (Spark): 20.000 Schreib- und 50.000 Lesezugriffe pro Tag, 1 GiB Speicher. Für eine Crew reicht das. Prüfe die aktuellen Werte auf https://firebase.google.com/pricing.

## Fehlermeldungen oben in der App

| Meldung | Lösung |
|---|---|
| „Anonyme Anmeldung nicht aktiviert“ | Teil 1, Schritt 4 prüfen |
| „API-Schlüssel in config.js prüfen“ | Werte in `config.js` kontrollieren (keine Leerzeichen, Anführungszeichen vorhanden) |
| „Zugriff verweigert – Firestore-Regeln prüfen“ | Teil 1, Schritt 6: Regeln veröffentlicht? |
| „Domain unter Autorisierte Domains eintragen“ | Firebase → Authentication → Einstellungen → Autorisierte Domains → `DEIN-NAME.github.io` hinzufügen |
| „Nur lokal – Firebase nicht eingerichtet“ | `config.js` noch nicht ausgefüllt (Teil 3) |
| „Offline – einmal mit Internet öffnen“ | Beim ersten Start fehlt das Netz; mit Internet öffnen |

## Daten und Quellen

Kartendaten © OpenStreetMap-Mitwirkende (ODbL), Seezeichen © OpenSeaMap, Kartendarstellung mit Leaflet.
