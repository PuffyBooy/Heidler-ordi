"""Schreibt docs/fehlercodes.md aus ordi/fehlercodes.csv.

uv run python scripts/fehlercodes_doku.py
"""

from __future__ import annotations

from pathlib import Path

from ordi import fehler

ZIEL = Path(__file__).resolve().parent.parent / "docs" / "fehlercodes.md"
BEREICHE = {
    "1": "Anmeldung und Arbeitsplätze",
    "2": "Patient:innen, Kartei, Pläne, Dokumente",
    "3": "Finanz",
    "4": "Kalender und SMS-Erinnerung",
    "5": "Chairside",
    "6": "Umstieg von Softdent",
    "7": "Verwaltung",
    "8": "Programm am Arbeitsplatz",
    "9": "Server",
}
KOPF = """# Fehlercodes

<!-- Erzeugt aus ordi/fehlercodes.csv mit scripts/fehlercodes_doku.py, nicht von Hand ändern. -->

Unter jeder Fehlermeldung steht ein Code wie `OH-2104`. Die erste Ziffer ist der Bereich, die Nummer ändert sich nie. Bei Störungen steht daneben eine Vorfallnummer wie `7K3Q9P`, mit ihr findet man genau diesen Fehler unter **Verwaltung › Fehler** (nur Admin).

- **Bedienung:** Eine Eingabe passt nicht. Wird nicht gesammelt.
- **Warnung, Fehler:** Störung am Server oder an einem Arbeitsplatz. Wird gezählt und gesammelt.

Gespeichert werden Code, Fehlertyp, Stelle im Programm, Arbeitsplatz und Zeit, höchstens 90 Tage nach dem letzten Auftreten. Meldungstexte, Eingaben, Patienten- und Benutzerdaten werden nicht gespeichert. Nichts davon verlässt den Server. Wer einen Fehler weitergeben will, kopiert dort den Bericht.

Geht die Oberfläche nicht, zeigt am Server `ordi fehler` mit den Zusätzen `--config` und `--daten` aus der Installation dieselbe Liste. Lässt sich ein Fehler nicht in die Datenbank schreiben, steht er mit Code und Vorfallnummer in `server.log`.
"""
STUFE = {"hinweis": "Bedienung", "warnung": "Warnung", "fehler": "Fehler"}


def text() -> str:
    teile = [KOPF]
    for ziffer, name in BEREICHE.items():
        teile.append(f"\n## {ziffer}xxx {name}\n\n| Code | Bedeutung | Was tun | Art |\n|---|---|---|---|\n")
        teile += [
            f"| {c.nummer} | {c.titel} | {c.hilfe} | {STUFE[c.stufe]} |\n"
            for c in fehler.katalog().values()
            if c.nummer[3] == ziffer
        ]
    return "".join(teile)


if __name__ == "__main__":
    ZIEL.write_text(text(), encoding="utf-8", newline="\n")
    print(f"Geschrieben: {ZIEL}")
