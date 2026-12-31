# Grenzen und offene Punkte

## Fehlt noch

- **e-card, ELGA, e-Rezept:** keine Anbindung an das e-card-System.
- **Kassenabrechnung:** keine Übermittlung an ÖGK, BVAEB oder SVS. Leistungen sind nur als Kasse oder privat gekennzeichnet.
- **Wahlarztabrechnung:** keine elektronische Einreichung (WAHonline).
- **Registrierkasse:** Das Programm ist keine Registrierkasse nach RKSV. Bar- und Kartenzahlungen weiterhin in der zertifizierten Kasse bonieren.
- **Röntgen:** keine Anbindung an Röntgensoftware.
- Ratenzahlungen, Mahnlauf und Kassabuch.
- Übernahme von Zahnstatus, Paro, KFO, Heilkostenplänen und offenen Beträgen aus Softdent. Stammdaten, Kartei, Termine und Dokumente: siehe [Umstieg](umstieg-von-softdent.md).

Diese Teile laufen bis dahin weiter über Softdent.

## Chairside

- Spracherkennung und Sprachmodell sind unter Windows noch nicht mit echter Hardware getestet.
- Vorschläge kommen aus festen Wortregeln. Sie erkennen gängige Formulierungen, nicht jede. Was nicht eindeutig ist, bleibt leer.
- Die iPad-App liegt weiter im Repo Chairside. Sie spricht dieselbe Schnittstelle (`schemas/openapi.json`).

## SMS-Erinnerung

- Noch nicht mit einem echten websms-Konto getestet. Ob eine SMS am Handy angekommen ist, meldet das Programm nicht, nur ob der Dienst sie angenommen hat.

## Vor echten Patientendaten

- Datenschutz: Folgenabschätzung, Verarbeitungsverzeichnis, Einwilligung für Tonaufnahmen.
- Prüfen lassen, ob Teile als Medizinprodukt gelten.
- Wiederherstellung einer Sicherung üben.
- Sicherheitsprüfung durch eine unabhängige Person.
