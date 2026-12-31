# Fehlercodes

<!-- Erzeugt aus ordi/fehlercodes.csv mit scripts/fehlercodes_doku.py, nicht von Hand ändern. -->

Unter jeder Fehlermeldung steht ein Code wie `OH-2104`. Die erste Ziffer ist der Bereich, die Nummer ändert sich nie. Bei Störungen steht daneben eine Vorfallnummer wie `7K3Q9P`, mit ihr findet man genau diesen Fehler unter **Verwaltung › Fehler** (nur Admin).

- **Bedienung:** Eine Eingabe passt nicht. Wird nicht gesammelt.
- **Warnung, Fehler:** Störung am Server oder an einem Arbeitsplatz. Wird gezählt und gesammelt.

Gespeichert werden Code, Fehlertyp, Stelle im Programm, Arbeitsplatz und Zeit, höchstens 90 Tage nach dem letzten Auftreten. Meldungstexte, Eingaben, Patienten- und Benutzerdaten werden nicht gespeichert. Nichts davon verlässt den Server. Wer einen Fehler weitergeben will, kopiert dort den Bericht.

Geht die Oberfläche nicht, zeigt am Server `ordi fehler` mit den Zusätzen `--config` und `--daten` aus der Installation dieselbe Liste. Lässt sich ein Fehler nicht in die Datenbank schreiben, steht er mit Code und Vorfallnummer in `server.log`.

## 1xxx Anmeldung und Arbeitsplätze

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-1001 | Nicht angemeldet oder Anmeldung abgelaufen | Mit der PIN neu anmelden. | Bedienung |
| OH-1002 | Kürzel oder PIN falsch | Person und PIN prüfen. Nach mehreren Fehlversuchen ist die Anmeldung kurz gesperrt. | Bedienung |
| OH-1003 | Anmeldung nach Fehlversuchen gesperrt | Einige Minuten warten oder unter Verwaltung › Personen entsperren lassen. | Bedienung |
| OH-1004 | PIN bei der Freigabe falsch | PIN noch einmal eingeben. | Bedienung |
| OH-1005 | Neue PIN hat das falsche Format | Nur Ziffern in der verlangten Länge verwenden. | Bedienung |
| OH-1006 | Neue PIN ist zu einfach | Keine gleichen Ziffern und keine Reihe verwenden. | Bedienung |
| OH-1007 | Berechtigung fehlt | Eine Person mit der passenden Rolle fragen. Rollen stehen unter Verwaltung › Personen. | Bedienung |
| OH-1008 | Rolle fehlt oder ist unbekannt | Mindestens eine Rolle auswählen. | Bedienung |
| OH-1009 | Kürzel ist schon vergeben | Ein anderes Kürzel wählen. | Bedienung |
| OH-1010 | Eigener Zugang lässt sich nicht sperren | Eine andere Person mit Admin-Rechten bitten. | Bedienung |
| OH-1101 | Arbeitsplatz ist nicht gekoppelt oder gesperrt | Unter Verwaltung › Arbeitsplätze einen neuen Code erzeugen und den Rechner koppeln. | Bedienung |
| OH-1102 | Kopplungscode ungültig, abgelaufen oder verbraucht | Einen neuen Code erzeugen. Er gilt 10 Minuten und nur einmal. | Bedienung |
| OH-1103 | Anmeldeanfrage ist abgelaufen | Noch einmal anmelden. | Bedienung |
| OH-1104 | Arbeitsplatz konnte sich nicht ausweisen | Kommt das wieder, den Arbeitsplatz sperren und neu koppeln. | Warnung |
| OH-1105 | Schlüssel des Arbeitsplatzes ist ungültig | Browser aktualisieren und neu koppeln. | Warnung |
| OH-1106 | Unbekannte Art von Gerät | Arbeitsplatz oder iPad auswählen. | Bedienung |
| OH-1107 | Dem iPad fehlt ein Raum | Beim Erzeugen des Codes einen Raum auswählen. | Bedienung |
| OH-1108 | Touch ID gibt es an diesem Gerät nicht | Mit der PIN freigeben. | Bedienung |

## 2xxx Patient:innen, Kartei, Pläne, Dokumente

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-2001 | Eintrag wurde nicht gefunden | Ansicht neu öffnen. Vielleicht wurde er an einem anderen Platz gelöscht. | Bedienung |
| OH-2002 | Eintrag wurde inzwischen geändert | Neu laden und die Änderung noch einmal machen. | Bedienung |
| OH-2003 | Nachname fehlt | Nachname eintragen. | Bedienung |
| OH-2004 | Patientennummer ist schon vergeben | Eine andere Nummer verwenden. | Bedienung |
| OH-2005 | Externe Nummer gibt es schon | Nach der Person suchen, bevor sie neu angelegt wird. | Bedienung |
| OH-2006 | Datum ist ungültig | Datum als TT.MM.JJJJ angeben. | Bedienung |
| OH-2101 | Kürzel fehlt im Leistungskatalog | Kürzel prüfen oder unter Verwaltung › Leistungen und Preise anlegen. | Bedienung |
| OH-2102 | Leistung braucht einen Zahn | Zahn anklicken oder vor das Kürzel schreiben. | Bedienung |
| OH-2103 | Zahnnummer gibt es nicht | Zahnnummer nach FDI angeben, zum Beispiel 36. | Bedienung |
| OH-2104 | Leistung braucht Flächen | Flächen anklicken oder angeben, zum Beispiel 36 mo K2. | Bedienung |
| OH-2105 | Unbekannte Zahnfläche | Nur M, O, D, B, L, P, I, V und Z verwenden. | Bedienung |
| OH-2106 | Text ist leer | Text eingeben. | Bedienung |
| OH-2107 | Unbekannte Art des Eintrags | Ansicht neu laden und noch einmal eintragen. | Bedienung |
| OH-2108 | Zahnstatus oder Status passt nicht | Zahn und Befund auswählen. | Bedienung |
| OH-2109 | Leistung ist schon verrechnet | Zuerst die Honorarnote stornieren. | Bedienung |
| OH-2110 | Paro-Messwert ist ungültig | Tiefen von 0 bis 15 mm eintragen und Zähne vollständig messen. | Bedienung |
| OH-2201 | Position oder Vorschlag ist schon erledigt | Ansicht neu laden. | Bedienung |
| OH-2301 | Unbekannte Dokumentkategorie | Eine Kategorie aus der Liste wählen. | Bedienung |
| OH-2302 | Datei ist leer oder zu groß | Datei prüfen und verkleinern. Dokumente dürfen 50 MB haben, Listen für den Umstieg 200 MB. | Bedienung |

## 3xxx Finanz

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-3001 | Betrag ist ungültig | Betrag prüfen. Mehr als der offene Betrag lässt sich nicht buchen. | Bedienung |
| OH-3002 | Keine Leistung ausgewählt | Mindestens eine Leistung ankreuzen. | Bedienung |
| OH-3003 | Leistung hat keinen Preis | Honorar in der Kartei oder im Leistungskatalog eintragen. | Bedienung |
| OH-3004 | Kassenleistung auf der Honorarnote | Nur Privatleistungen auswählen. | Bedienung |
| OH-3005 | Leistung wurde schon in Softdent verrechnet | Nicht noch einmal verrechnen. | Bedienung |
| OH-3006 | Leistung ist schon verrechnet oder geändert | Akte neu laden und neu auswählen. | Bedienung |
| OH-3007 | Honorarnote ist schon storniert | Nichts zu tun. | Bedienung |
| OH-3008 | Zur Honorarnote gibt es Zahlungen | Zuerst die Zahlungen stornieren. | Bedienung |
| OH-3009 | Unbekannte Zahlungsart | Eine Zahlungsart aus der Liste wählen. | Bedienung |
| OH-3010 | Honorarnote ist nicht überfällig | Erst nach dem Zahlungsziel mahnen. | Bedienung |
| OH-3011 | Heute wurde schon gemahnt | Frühestens morgen wieder mahnen. | Bedienung |

## 4xxx Kalender und SMS-Erinnerung

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-4001 | Termin überschneidet sich | Andere Zeit wählen oder trotzdem eintragen. | Bedienung |
| OH-4002 | Beginn oder Ende passt nicht | Das Ende muss nach dem Beginn liegen. | Bedienung |
| OH-4003 | Zeitraum ist ungültig oder zu lang | Kürzeren Zeitraum wählen. | Bedienung |
| OH-4004 | Dauer ist ungültig | 5 bis 600 Minuten angeben. | Bedienung |
| OH-4005 | Unbekannter Wartestand | Kalender neu laden. | Bedienung |
| OH-4101 | Zugang zum SMS-Dienst fehlt | Unter Verwaltung › SMS-Erinnerung den API-Token von websms eintragen. | Bedienung |
| OH-4102 | Mobilnummer ungültig | Nummer mit Vorwahl angeben, zum Beispiel 0664 oder +49, ohne Zusätze. | Bedienung |
| OH-4103 | SMS-Dienst lehnt den Zugang ab | API-Token, Absender und Konto bei websms prüfen. Offene Erinnerungen gehen danach von selbst hinaus. | Fehler |
| OH-4104 | SMS-Dienst nicht erreichbar oder Limit erreicht | Internet am Server und Guthaben bei websms prüfen. Es wird von selbst wiederholt. | Warnung |
| OH-4105 | SMS-Dienst hat eine Erinnerung abgelehnt | Im Kalender ist der Termin markiert. Mobilnummer prüfen und die Person anrufen. | Warnung |
| OH-4106 | Unklar, ob eine Erinnerung verschickt wurde | Wird nicht wiederholt, damit niemand zwei SMS bekommt. Im Kalender ist der Termin markiert, bei Bedarf anrufen. | Warnung |
| OH-4107 | Erinnerung nicht rechtzeitig verschickt | Der Server war aus oder der Dienst nicht erreichbar. Im Kalender ist der Termin markiert, bei Bedarf anrufen. | Warnung |

## 5xxx Chairside

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-5001 | Chairside ist ausgeschaltet | Einschalten unter Verwaltung › Chairside. | Bedienung |
| OH-5002 | Einwilligung zur Aufnahme fehlt | Einwilligung in der Akte unter Chairside eintragen. | Bedienung |
| OH-5003 | Im Raum läuft schon eine Aufnahme | Die laufende Aufnahme zuerst beenden. | Bedienung |
| OH-5004 | Es läuft gerade eine Aufnahme | Aufnahme beenden und noch einmal versuchen. | Bedienung |
| OH-5005 | Aufnahme ist schon beendet | Bei Bedarf eine neue Aufnahme starten. | Bedienung |
| OH-5006 | Es wurde noch nichts aufgenommen | Mikrofon prüfen und die Aufnahme neu starten. | Bedienung |
| OH-5007 | Höchstdauer der Aufnahme erreicht | Für den Rest eine neue Aufnahme starten. | Bedienung |
| OH-5008 | Aufnahme ist nicht mehr möglich | Eine neue Aufnahme starten. | Bedienung |
| OH-5009 | Behandlung gehört zu einem anderen Raum | Am Gerät des richtigen Raums öffnen. | Bedienung |
| OH-5010 | Angaben zur Behandlung fehlen | Fehlende Felder ausfüllen. | Bedienung |
| OH-5011 | Behandelnde Person ist nicht als Ärztin oder Arzt eingetragen | Andere Person wählen oder die Rolle anpassen. | Bedienung |
| OH-5012 | Behandlung gehört einer anderen Ärztin oder einem anderen Arzt | Die behandelnde Person muss das selbst tun. | Bedienung |
| OH-5013 | Schritt passt nicht zum Stand der Behandlung | Ansicht neu laden. | Bedienung |
| OH-5014 | Grund fehlt | Einen Grund angeben. | Bedienung |
| OH-5101 | Entwurf ist noch nicht fertig | Kurz warten, bis die Auswertung fertig ist. | Bedienung |
| OH-5102 | Änderung am Entwurf passt nicht | Feld nicht leer lassen und Eingabe prüfen. | Bedienung |
| OH-5103 | Rückfragen sind noch offen | Alle Rückfragen beantworten. | Bedienung |
| OH-5104 | Rückfrage ist schon beantwortet | Ansicht neu laden. | Bedienung |
| OH-5105 | Antwort auf die Rückfrage ist ungültig | Eine der angebotenen Antworten wählen. | Bedienung |
| OH-5106 | Freigabe ist noch nicht möglich | Zuerst alle Rückfragen beantworten. | Bedienung |
| OH-5107 | Eintrag ist noch nicht freigegeben | Zuerst freigeben. | Bedienung |
| OH-5108 | Freigabe war nicht erfolgreich | Ansicht neu laden und noch einmal freigeben. | Bedienung |
| OH-5109 | Unbekannte Art der Freigabe | Mit der PIN freigeben. | Bedienung |
| OH-5110 | Signatur passt nicht zum Eintrag | Eintrag neu laden und mit der PIN freigeben. | Warnung |
| OH-5111 | Inhalte sind nach Ablauf der Frist gelöscht | Der freigegebene Eintrag steht weiter in der Kartei. | Bedienung |
| OH-5112 | Tonaufnahme ist schon gelöscht | Das ist gewollt. Der Eintrag bleibt erhalten. | Bedienung |
| OH-5113 | Zu dieser Behandlung gibt es keine Tonaufnahme | Nichts zu tun. | Bedienung |
| OH-5114 | Zuordnung der Mikrofone ist ungültig | Beide Kanäle zuordnen. | Bedienung |
| OH-5115 | Unbekannte Antwort zur Zustimmung | Zugestimmt, abgelehnt oder Bedenkzeit wählen. | Bedienung |
| OH-5116 | Form der Einwilligung ist ungültig | Eine Form aus der Liste wählen. | Bedienung |
| OH-5117 | Umfang der Einwilligung ist ungültig | Die Aufnahme muss enthalten sein. | Bedienung |
| OH-5118 | Einwilligung ist schon widerrufen | Nichts zu tun. | Bedienung |
| OH-5119 | Unbekannte Aktion bei den Wörtern | Ansicht neu laden. | Bedienung |
| OH-5120 | Wort gibt es schon | Nichts zu tun. | Bedienung |
| OH-5121 | Unbekannte Art von Wort | Ansicht neu laden. | Bedienung |
| OH-5122 | Wort ist zu kurz oder zu lang | 2 bis 60 Zeichen verwenden. | Bedienung |
| OH-5201 | Tonaufnahme ist nicht lesbar | Mikrofon prüfen und neu aufnehmen. | Warnung |
| OH-5202 | Transkript hat das falsche Format | Datei neu erzeugen. | Warnung |
| OH-5203 | Tonblock kam beschädigt an | Netzwerk des Raums prüfen, wenn das öfter vorkommt. | Warnung |
| OH-5204 | Tonblock hat ein unbekanntes Format | Browser oder iPad-App aktualisieren. | Warnung |
| OH-5205 | Tonblock hat die falsche Länge | Browser oder iPad-App aktualisieren. | Warnung |
| OH-5206 | Tonblock ist unvollständig | Netzwerk des Raums prüfen. | Warnung |
| OH-5301 | Spracherkennung ist gescheitert | Der Server versucht es von selbst wieder. Bleibt es dabei, prüfen ob die Spracherkennung eingerichtet ist (Schalter -MitSprache). | Warnung |
| OH-5302 | Sprachmodell antwortet nicht | Prüfen, ob Ollama am Server läuft und das Modell geladen ist. Der Server versucht es noch einmal. | Warnung |
| OH-5303 | Auswertung eines Gesprächs ist gescheitert | Der Server versucht es von selbst wieder. | Warnung |
| OH-5304 | Auswertung eines Gesprächs endgültig gescheitert | Den Eintrag von Hand in die Kartei schreiben und den Fehler melden. | Fehler |
| OH-5305 | Freigegebener Eintrag kam nicht in die Kartei | Unter Freigaben noch einmal übernehmen. Klappt das nicht, von Hand eintragen und melden. | Fehler |
| OH-5306 | Vorschläge konnten nicht gebildet werden | Die Kartei ist vollständig. Befund, Plan und Folgetermin von Hand eintragen. | Warnung |

## 6xxx Umstieg von Softdent

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-6001 | Datei enthält keine Tabelle | Liste noch einmal aus Softdent ausgeben. | Bedienung |
| OH-6002 | Datei ist weder Excel noch CSV | Als .xlsx oder CSV speichern. | Bedienung |
| OH-6003 | Altes Excel-Format | In Excel als .xlsx oder CSV speichern. | Bedienung |
| OH-6004 | Zuordnung der Spalten ist ungültig | Dateien neu auswählen. | Bedienung |
| OH-6005 | Eine Spalte ist nicht zugeordnet | Fehlende Spalte in der Vorschau zuordnen. | Bedienung |

## 7xxx Verwaltung

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-7001 | Einstellung ist ungültig | Werte prüfen, vor allem Zeiten und Zahlungsziel. | Bedienung |
| OH-7002 | Raum gibt es schon | Einen anderen Namen wählen. | Bedienung |
| OH-7003 | Kürzel der Leistung ist ungültig | 1 bis 8 Zeichen ohne Leerzeichen verwenden. | Bedienung |
| OH-7004 | Abrechnungsart ist ungültig | Kasse oder privat wählen. | Bedienung |
| OH-7005 | Wert im Leistungskatalog ist ungültig | Platz und Abrechnung aus der Liste wählen. | Bedienung |

## 8xxx Programm am Arbeitsplatz

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-8001 | Server ist nicht erreichbar | Netzwerkkabel oder WLAN prüfen, dann ob der Server läuft. Betrifft es alle Plätze, den Server neu starten. | Warnung |
| OH-8002 | Unerwartete Antwort vom Server | Seite neu laden (Strg+F5). Kommt es wieder, melden. | Fehler |
| OH-8003 | Fehler im Programm am Arbeitsplatz | Prüfen, ob der letzte Schritt gespeichert ist, dann neu laden (Strg+F5) und melden. | Fehler |
| OH-8004 | Teil des Programms wurde nicht geladen | Seite neu laden (Strg+F5). | Fehler |
| OH-8005 | Mikrofon lässt sich nicht öffnen | Mikrofon anstecken, in Windows und im Browser erlauben und kein anderes Programm darauf zugreifen lassen. | Warnung |
| OH-8006 | Server hat einen Teil der Aufnahme abgelehnt | Aufnahme beenden, Entwurf genau prüfen und fehlende Stellen ergänzen. | Warnung |
| OH-8007 | Mikrofon wurde während der Aufnahme getrennt | Kabel oder Funkverbindung prüfen und die Aufnahme beenden. | Warnung |
| OH-8900 | Gibt es nur mit dem echten Server | In der Demo nicht möglich. | Bedienung |

## 9xxx Server

| Code | Bedeutung | Was tun | Art |
|---|---|---|---|
| OH-9001 | Unerwarteter Fehler am Server | Prüfen, ob der letzte Schritt gespeichert ist, und mit der Vorfallnummer melden. | Fehler |
| OH-9002 | Eine Angabe ist ungültig | Eingabe prüfen. Stimmt alles, ist es ein Programmfehler und gehört gemeldet. | Warnung |
| OH-9003 | Fehler in einem Hintergrunddienst | Der Dienst läuft weiter. Kommt es öfter vor, melden. | Fehler |
| OH-9004 | Server konnte nicht starten | Prüfen, ob das Programm schon läuft oder ein anderes den Port 8443 belegt. | Fehler |
| OH-9101 | Datenbank war zu lange belegt | Noch einmal versuchen. Kommt es öfter vor, prüfen ob ein Virenscanner auf den Datenordner zugreift. | Fehler |
| OH-9102 | Datenbank ist beschädigt | Sofort aufhören zu arbeiten, Server beenden und eine Sicherung zurückspielen. | Fehler |
| OH-9103 | Festplatte am Server ist voll | Platz schaffen. Bis dahin wird nichts gespeichert. | Fehler |
| OH-9104 | Server kann eine Datei nicht lesen oder schreiben | Festplatte und Zugriffsrechte am Server prüfen. | Fehler |
| OH-9105 | Gespeicherte Daten lassen sich nicht entschlüsseln | Prüfen, ob hauptschluessel.bin zur Datenbank gehört. Nichts löschen und melden. | Fehler |
| OH-9106 | Tägliche Sicherung ist gescheitert | Prüfen, ob das Sicherungslaufwerk angeschlossen ist und Platz hat. | Fehler |
| OH-9201 | Technische Angabe fehlt in der Anfrage | Seite neu laden oder die iPad-App aktualisieren. | Warnung |
| OH-9202 | Anfrage wurde mit anderem Inhalt wiederholt | Seite neu laden und noch einmal versuchen. | Warnung |
| OH-9203 | Versionsangabe fehlt in der Anfrage | Seite neu laden oder die iPad-App aktualisieren. | Warnung |
| OH-9204 | Technisch ungültige Änderung am Entwurf | Seite neu laden und noch einmal versuchen. | Warnung |
| OH-9205 | Übertragene Daten sind beschädigt | Seite neu laden oder die iPad-App aktualisieren. | Warnung |
