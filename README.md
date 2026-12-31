# Ordinationssoftware Heidler

Praxissoftware für die Ordination Heidler, im Aufbau an Softdent angelehnt, mit eingebautem Chairside. Server und Arbeitsplätze laufen unter Windows.

**Stand: Prototyp zum Ausprobieren mit erfundenen Daten.** Noch nicht für echte Patientendaten freigegeben, siehe [Grenzen](docs/grenzen.md).

## Ausprobieren

- **Im Browser:** <https://puffybooy.github.io/Heidler-ordi/> (alle Daten erfunden, nichts wird gespeichert)
- **Am Windows-Rechner:** Repo als ZIP laden, entpacken, `windows\ausprobieren.cmd` doppelklicken. Adresse, Kopplungscode und Test-PINs stehen im Fenster. Edge warnt im Testmodus vor dem Zertifikat: „Erweitert“, dann „Weiter“.

## Was drin ist

| Bereich | Taste | Inhalt |
|---|---|---|
| Suche | F3 | Name, Nummer, Geburtsdatum, SVNR |
| Kartei und Zahnschema | F4 | Leistungen mit Maus oder Kürzel (`36 mo K2`), Text, Historie |
| Status | F5 | Befund und Altbefund je Zahn |
| Planung | F6 | Heil- und Kostenpläne, Übernahme in die Kartei |
| Stammdaten | F7 | Versicherung, Anamnese, Warnhinweise |
| Finanz | F8 | Honorarnoten, Zahlungen, offene Beträge |
| Termine | F9 | Tag und Woche je Raum, Warteliste, Status |
| Paro, KFO | F10, F2 | Paro-Status, KFO-Eintragungen |
| Chairside | | Aufnahme im Raum, Entwurf mit Beleg, Freigabe schreibt in die Kartei |

## Anleitungen

- [Installation unter Windows](docs/installation-windows.md)
- [Umstieg von Softdent](docs/umstieg-von-softdent.md)
- [Grenzen und offene Punkte](docs/grenzen.md)

## Entwickeln

```
uv sync
uv run ordi testmodus --neu
uv run pytest -q
```
