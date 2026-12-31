# Heidler-ordi: Regeln für die Arbeit im Repo

- Sprache: Deutsch (Bezeichner, Kommentare, Doku). Beispiele nur mit erfundenen Daten, nie echte Patientendaten. **Das Repo und die Demoseite sind öffentlich.**
- **Nie ins Repo:** `daten/`, Sicherungen, `ordi.toml`, Schlüssel, Aufnahmen, Exporte aus Softdent.
- **Branches:** `main` ist der stabile Stand, von dort kommt die Demoseite. Neues auf einem eigenen Branch und per Pull Request gegen `main`.
- Läuft unter Windows (Server und Arbeitsplätze). `.ps1` mit UTF-8-BOM und tauglich für Windows PowerShell 5.1, `.cmd` nur ASCII.
- Bedienung orientiert sich an Softdent: F2 bis F10, Eingabezeile, Kürzel. Vor Änderungen `docs/umstieg-von-softdent.md` lesen.
- Chairside wird nicht kopiert oder geändert, sondern als fester Stand eingebunden (`pyproject.toml`). Neuer Stand: Commit eintragen, `uv lock`, Tests.
- Eigene Tabellen heißen `ordi_…`, Migrationen in `ordi/migrationen/`. Einträge werden nie überschrieben: neue Fassung, alte bleibt in der Historie.
- Die Oberfläche (`ordi/web`) hat keinen Build-Schritt und keine fremden Bibliotheken. Die Demo ist dieselbe Oberfläche, `js/demo.js` ersetzt den Server: neue API-Aufrufe auch dort ergänzen.
- **Prüfen vor jedem Push:** `uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest -q && node --test tests/*.test.mjs`. Ablauf im Browser: `tests/e2e/ablauf.mjs`.
