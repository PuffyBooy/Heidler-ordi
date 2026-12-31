# Heidler-ordi: Regeln für die Arbeit im Repo

- Sprache: Deutsch (Bezeichner, Kommentare, Doku). Beispiele nur mit erfundenen Daten, nie echte Patientendaten. **Das Repo und die Demoseite sind öffentlich.**
- **Nie ins Repo:** `daten/`, Sicherungen, `ordi.toml`, Schlüssel, Aufnahmen, Exporte aus Softdent.
- **Branches:** `main` ist der stabile Stand, von dort kommt die Demoseite. Neues auf einem eigenen Branch und per Pull Request gegen `main`.
- Läuft unter Windows (Server und Arbeitsplätze). `.ps1` mit UTF-8-BOM und tauglich für Windows PowerShell 5.1, `.cmd` nur ASCII.
- Bedienung orientiert sich an Softdent: F2 bis F10, Eingabezeile, Kürzel. Vor Änderungen `docs/umstieg-von-softdent.md` lesen.
- Chairside ist Teil dieses Programms (`chairside/`, übernommen aus PuffyBooy/Chairside, `main` ef17d0e) und wird hier weiterentwickelt. Das alte Repo wird von hier aus nicht geändert, dort liegt weiter die iPad-App. Ihre Schnittstelle `/api/v1` bleibt stabil: `schemas/openapi.json` und Test.
- `chairside/` kennt `ordi/` nicht. Der Schalter „Chairside“ (Einstellung `chairside`) wirkt über `Kern.aufnahme_erlaubt`. Löschfristen laufen auch ausgeschaltet.
- Vorschläge aus dem Gespräch (`ordi/vorschlaege.py`) schreiben nie von selbst in Akte oder Kalender, immer erst nach einem Klick.
- Eigene Tabellen heißen `ordi_…`, Migrationen in `ordi/migrationen/`. Einträge werden nie überschrieben: neue Fassung, alte bleibt in der Historie.
- Fehler: Jeder `Problem`-Code braucht eine Zeile in `ordi/fehlercodes.csv` (Nummern nie ändern oder neu vergeben), danach `uv run python scripts/fehlercodes_doku.py`. Gesammelt wird in `ordi/fehler.py` und `js/fehler.js`, nie mit Meldungstext oder Eingaben. Nichts davon verlässt den Server.
- SMS-Erinnerung (`ordi/sms.py`, `docs/sms-erinnerung.md`) ist die einzige Stelle, die Patientendaten nach außen schickt: nur Mobilnummer, Datum und Uhrzeit, nur mit Einwilligung. Tests und Testmodus verschicken nie etwas.
- Die Oberfläche (`ordi/web`) hat keinen Build-Schritt und keine fremden Bibliotheken. Die Demo ist dieselbe Oberfläche, `js/demo.js` ersetzt den Server: neue API-Aufrufe auch dort ergänzen. Neue Bereiche auch in den Rundgang (`js/rundgang.js`), geänderte Rollen in `RECHTE` (`js/demo.js`). Die nachgestellte Einrichtung folgt `windows/*.ps1`, `tests/rundgang.test.mjs` vergleicht die Schritte.
- **Prüfen vor jedem Push:** `uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest -q && node --test tests/*.test.mjs`. Ablauf im Browser: `tests/e2e/ablauf.mjs`.
