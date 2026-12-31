# Umstieg von Softdent

Das Programm übernimmt den Aufbau und die Tasten, aber nicht Namen, Grafiken oder Code von Softdent. Der Aufbau ist aus öffentlich zugänglichen Bildern und Beschreibungen abgeleitet und muss mit der Ordination abgeglichen werden.

## Tasten

F2 KFO · F3 Suche · F4 Zahnschema · F5 Status · F6 Planung · F7 Stammdaten · F8 Finanz · F9 Termine · F10 Paro

## Eingabezeile

Zahn, Flächen, Kürzel, Enter: `36 mo K2`. Mehrere Zähne: `14,15 K1`. Oder Zahn und Flächen im Schema anklicken und die Leistung wählen.

## Daten übernehmen

1. **Prüfen, was da ist.** Am Softdent-Server `windows\softdent-pruefen.cmd` doppelklicken. Am Desktop entsteht `softdent-aufbau.txt` mit Namen von Tabellen und Spalten und der Anzahl der Zeilen, ohne Patientendaten. Damit lässt sich die Abfrage für die vollständige Übernahme schreiben.
2. **Team anlegen** (Verwaltung → Personen), mit denselben Kürzeln wie in Softdent.
3. **Listen hineinziehen** (Verwaltung → Umstieg von Softdent). Excel oder CSV, alle auf einmal, Reihenfolge egal. Zuerst läuft immer eine Probe, die nichts speichert.
4. **Dokumente:** den Ordner wählen. Zugeordnet wird nur, wenn Nummer und Nachname im Datei- oder Ordnernamen stehen.

Der Schritt 3 darf beliebig oft wiederholt werden, auch kurz vor der Umstellung. Es kommen nur die Unterschiede. Bei großen Listen am besten außerhalb der Ordinationszeit, das Programm ist währenddessen kurz blockiert.

### Welche Spalten es braucht

| Liste | mindestens | außerdem |
|---|---|---|
| Patient:innen | Nachname, dazu Vorname, Geburtsdatum oder SVNR | Patientennummer (dringend empfohlen), Adresse, Telefon, Versicherung, Allergien, Recall … |
| Kartei | Patientennummer, Datum, Kürzel oder Behandlung | Zahn, Fläche, Honorar, Kasse/privat, Behandler:in |
| Termine | Patientennummer, Datum, Beginn | Ende oder Dauer, Raum, Behandler:in, Terminart, Notiz |
| Leistungen | Kürzel und Bezeichnung oder Preis | Kasse/privat |

Heißen die Spalten anders, lassen sie sich in der Probe von Hand zuordnen.

### Was dabei passiert

- Patientennummern bleiben. Ist eine Nummer hier schon vergeben, bekommt die Person eine neue, die alte steht in der Notiz.
- Leistungen mit bekanntem Kürzel erscheinen auch im Zahnschema. Alles andere kommt vollständig als Text in die Kartei. Kommt das Kürzel später in den Katalog, wird beim nächsten Durchlauf eine Leistung daraus.
- Übernommene Leistungen sind mit „Softdent“ gekennzeichnet und kommen auf keine neue Honorarnote.
- In Softdent geänderte oder gelöschte Zeilen eines Tages werden hier storniert und bleiben in der Historie. Künftige Termine, die in der neuen Liste fehlen, ebenso (nur im Zeitraum und in den Räumen der Liste). Enthält eine Liste Fehler, wird nichts storniert.
- Was hier geändert wurde, überschreibt die Übernahme nicht.

## Kommt alles mit?

| Daten | Stand |
|---|---|
| Stammdaten, Kartei, Leistungen und Preise, Termine | Übernahme fertig, mit erfundenen Listen getestet. Mit echten Listen aus Softdent noch nicht. |
| Röntgenbilder, Befunde, Briefe | Als Dateien ja. Ob Softdent sie als Dateien, in der Datenbank oder in einem eigenen Bildprogramm ablegt, zeigt erst der Server. |
| Zahnstatus, Paro, KFO, Heilkostenpläne | Noch keine Übernahme. Hängt vom Aufbau der Datenbank ab. |
| Honorarnoten, Zahlungen, offene Beträge | Nicht vorgesehen: Alte Rechnungen in Softdent fertig abwickeln und dort aufbewahren. |
| e-card, Kassenabrechnung, Registrierkasse | Keine Übernahme möglich, das sind Anbindungen und keine Daten. Siehe [Grenzen](grenzen.md). |

Bekannt ist aus den [Systemvoraussetzungen](https://download.softdent.at/Hardwareanforderungen.pdf) von Softdent: Die Daten liegen in einem Microsoft SQL Server Express in der Ordination. Laut [Versionshinweisen](http://version.softdent.at/softdent) lässt sich die Leistungsliste als Excel ausgeben. Einen Export der ganzen Kartei nennen die öffentlichen Seiten nicht. Die Tabellen selbst sind nicht dokumentiert, deshalb das Prüfprogramm. Ist der Zugang gesperrt, braucht es einen Lesezugang oder einen Export vom Anbieter.

## Vorschlag für den Ablauf

1. Mit erfundenen Daten ausprobieren und Unterschiede notieren.
2. Aufbau prüfen, Listen erstellen, Probe ansehen. Stichprobe: zehn Karteien nebeneinander vergleichen.
3. Einige Wochen parallel arbeiten. Softdent bleibt führend, neue Personen nur dort anlegen und regelmäßig neu übernehmen.
4. Erst umstellen, wenn die Punkte in [Grenzen](grenzen.md) geklärt sind: nach Ordinationsschluss ein letztes Mal übernehmen, ab dem nächsten Tag hier arbeiten.
5. Softdent und seine Datensicherung lesbar behalten. Die Aufbewahrungspflicht beträgt [mindestens zehn Jahre](https://www.jusline.at/gesetz/zaeg/paragraf/19) (§ 19 Zahnärztegesetz).
