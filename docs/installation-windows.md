# Installation unter Windows

## Server

Voraussetzung: Windows 10/11 oder Windows Server ab 2019, 64 Bit, Internet während der Installation, Netzwerkprofil „Privat“ oder „Domäne“. Laufwerk mit BitLocker verschlüsseln.

1. Repo als ZIP laden und entpacken.
2. `windows\server-einrichten.cmd` doppelklicken und die Administrator-Abfrage bestätigen. Für mehr Auswahl in einer Administrator-PowerShell:
   ```
   powershell -ExecutionPolicy Bypass -File windows\server-einrichten.ps1 -Sicherung D:\ -MitSprache
   ```
   `-Sicherung` ist das Ziel der täglichen Sicherung (andere Festplatte), `-MitSprache` installiert die Spracherkennung für Chairside.
3. PIN für das Verwaltungskonto `ADMIN` festlegen.
4. Das Symbol „Ordination Heidler“ öffnen und den angezeigten Kopplungscode eingeben. Er gilt 10 Minuten.
5. `C:\ProgramData\Ordi\daten\hauptschluessel.bin` auf einen USB-Stick kopieren und versperrt aufbewahren. **Ohne diese Datei ist keine Sicherung lesbar.**

Der Server startet mit Windows, auch wenn niemand angemeldet ist. Er läuft unter einem Dienstkonto mit wenig Rechten.

| Was | Wo |
|---|---|
| Programm | `C:\Program Files\Ordi` |
| Daten, Einstellungen, Protokoll | `C:\ProgramData\Ordi` |
| Aufgaben | Aufgabenplanung: „Ordi Server“, „Ordi Sicherung“ (20:30) |
| Port | 8443, nur aus dem eigenen Netz |

## Arbeitsplätze

1. Den Ordner `C:\Program Files\Ordi\arbeitsplatz` vom Server auf einen USB-Stick kopieren.
2. Am Arbeitsplatz `arbeitsplatz-einrichten.cmd` starten und den Fingerabdruck mit der Anzeige am Server vergleichen.
3. Symbol am Desktop öffnen. Den Kopplungscode erzeugt die Verwaltung im Programm.

Der Rechner vertraut danach dem Zertifikat des Ordinationsservers. Deshalb das Datenverzeichnis des Servers nie freigeben.

## Neue Version

Neues ZIP entpacken und `server-einrichten.cmd` nochmals starten. Das Skript sichert zuerst, tauscht dann das Programm und startet neu. Daten und Einstellungen bleiben.

## Sprachmodell für Chairside

Der Entwurf der Dokumentation kommt von einem Sprachmodell am eigenen Server, nichts geht ins Internet.

1. [Ollama für Windows](https://docs.ollama.com/windows) installieren.
2. `ollama pull qwen3.5:9b`

Ollama startet normalerweise erst, wenn sich jemand am Server anmeldet. Damit es ohne Anmeldung läuft, empfiehlt Ollama die ZIP-Version als Dienst, zum Beispiel mit NSSM. Für flüssiges Arbeiten braucht der Server eine NVIDIA-Karte. Spracherkennung auf der Karte braucht zusätzlich CUDA 12 und cuDNN 9 ([Anforderungen](https://github.com/SYSTRAN/faster-whisper)). Ohne Karte funktioniert sie, aber langsamer.

**Noch nicht mit echter Hardware getestet:** Spracherkennung und Sprachmodell unter Windows.

## Läuft die Sicherung?

Verwaltung › Server zeigt die letzte Sicherung und warnt, wenn sie älter als einen Tag ist.

## Sicherung zurückspielen

1. In der Aufgabenplanung „Ordi Server“ beenden.
2. Aus dem gewünschten Ordner `ordi-JJJJMMTT-…` die Datei `chairside.db` und, falls vorhanden, den Ordner `dokumente` nach `C:\ProgramData\Ordi\daten` kopieren. Vorher dort `chairside.db-wal` und `chairside.db-shm` entfernen.
3. Auf einem neuen Rechner auch `hauptschluessel.bin` vom USB-Stick dorthin kopieren.
4. „Ordi Server“ wieder starten.

Das sollte die Ordination vor dem echten Betrieb einmal üben.

## Wenn etwas nicht geht

- Fehler nachsehen: Verwaltung › Fehler, die Codes erklärt [fehlercodes.md](fehlercodes.md)
- Protokoll: `C:\ProgramData\Ordi\protokoll\server.log`
- Arbeitsplatz erreicht den Server nicht: Netzwerkprofil am Server auf „Privat“ stellen.
- Server hat einen neuen Namen: das Zertifikat neu ausstellen (`& "C:\Program Files\Ordi\programm\.venv\Scripts\ordi.exe" --daten C:\ProgramData\Ordi\daten zertifikat` in einer Administrator-PowerShell), `server-einrichten.cmd` nochmals starten, Arbeitsplätze neu einrichten.
- Das Server-Zertifikat gilt 397 Tage und erneuert sich beim Start. Den Server deshalb mindestens einmal im Monat neu starten (macht Windows Update meist von selbst).
