# Terminerinnerung per SMS

Patient:innen bekommen 26 Stunden vor dem Termin eine SMS mit Datum, Uhrzeit und Telefonnummer der Ordination. Verschickt wird über **websms** von LINK Mobility Austria in Graz. Das ist der Nachfolger von sms.at, das es [seit Dezember 2023 nicht mehr gibt](https://www.linkmobility.com/de/news/sms-at-schliesst-ihre-pforten).

**Noch nicht mit einem echten Konto getestet.** Die Anfrage folgt der [Beschreibung von websms](https://developer.websms.com/smsmessaging_text_post). Vor dem Einschalten eine Test-SMS schicken.

## Einrichten

1. Bei [websms](https://www.websms.com/) registrieren. Testkonten sind kostenlos und senden nur an die eigene, bestätigte Nummer.
2. Im Portal die Zwei-Faktor-Anmeldung einschalten, dann unter „API administration“ › „API access data“ einen Token anlegen ([Anleitung](https://developer.linkmobility.eu/schnellstart)).
3. Im Programm unter Verwaltung › Ordination die Telefonnummer eintragen.
4. Verwaltung › SMS-Erinnerung (nur Admin): Token speichern, Test-SMS an das eigene Handy, dann einschalten.

Der Token liegt verschlüsselt in der Datenbank und wird nie angezeigt. Er gehört nicht in Mails, Chats oder das Repo. Der Server braucht Internet und muss `api.linkmobility.eu` erreichen.

## Wer eine SMS bekommt

In den Stammdaten (F7) müssen eine Mobilnummer und das Datum der Einwilligung stehen. Widerruft jemand, das Datum löschen. Der Stand steht in jedem Termin im Kalender. Hat eine Erinnerung nicht geklappt, trägt der Termin eine rote Marke „SMS“.

## Wann

| Fall | Was passiert |
|---|---|
| Normal | 26 Stunden vorher, zwischen 8 und 20 Uhr |
| Termin vor 10 Uhr | Der Zeitpunkt läge vor 8 Uhr. Die SMS geht deshalb am Abend davor um 19 Uhr, also zwei Tage vor dem Termin |
| Termin kurzfristig vereinbart | Keine SMS |
| Verschoben | Erinnerung an die neue Zeit, auch wenn die alte schon verschickt war |
| Abgesagt | Keine SMS |
| Mehrere Termine am selben Tag | Eine SMS, für den ersten |
| Server oder Internet war aus | Wird nachgeholt, bis drei Stunden vor dem Termin, sonst rote Marke |
| Unklar, ob der Dienst sie angenommen hat | Kein zweiter Versuch, rote Marke |
| Gerade erst eingeschaltet | Nur Termine, deren Zeitpunkt noch kommt |

Stunden, Sendezeit, Absender und Text sind einstellbar.

## Datenschutz

- An websms gehen nur Mobilnummer und Text. Name, Behandlung und Notiz nie.
- **Einwilligung:** Laut Bundesverwaltungsgericht (W 292 2282284-1, 3.6.2024) braucht eine Terminerinnerung die ausdrückliche Einwilligung ([Bericht der Ärztekammer für OÖ](https://www.infofueraerzte.at/news/detail/terminerinnerung-einer-ordination-per-sms-bedarf-ausdruecklicher-patienteneinwilligung)). Deshalb verschickt das Programm ohne sie nichts.
- **Auftragsverarbeitung:** Mit LINK Mobility braucht es eine Vereinbarung nach Art. 28 DSGVO ([Vorlage von websms](https://www.websms.com/dokumente/LINK_Mobility_Auftragsverarbeitungsvereinbarung.pdf)).
- Die Erinnerung gehört ins Verarbeitungsverzeichnis.
- Im Programm bleibt 90 Tage lang, wann zu welchem Termin gesendet wurde, ohne Text und Nummer. Das Protokoll vermerkt den Versand dauerhaft, ebenfalls ohne beides.

Das ist keine Rechtsberatung. Im Zweifel die Zahnärztekammer fragen.
