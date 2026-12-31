"""Befehle für den Server: einrichten, starten, ausprobieren, sichern."""

from __future__ import annotations

import argparse
import contextlib
import logging
import shutil
import sqlite3
import sys
import threading
from datetime import timedelta
from pathlib import Path
from typing import Any

from chairside import auth, tls
from chairside.config import Einstellungen, lade_einstellungen
from chairside.db import Transaktion
from chairside.kern import Kern
from chairside.server import _hostnamen, _pin, ersteinrichtung, notfall_kopplungscode
from ordi import __version__, basis, fehler, sms
from ordi.app import BEISPIELE, erzeuge_app
from ordi.bruecke import Bruecke

TEST_ADMIN, TEST_ARZT, TEST_ASSISTENZ = ("ADMIN", "907153"), ("DR-A", "482916"), ("AS-B", "735104")


def _einstellungen(datei: str | None) -> Einstellungen:
    pfad = Path(datei) if datei else Path("ordi.toml")
    if datei and not pfad.exists():
        raise ValueError(f"Einstellungsdatei {pfad} gibt es nicht")
    if pfad.exists():
        return lade_einstellungen(pfad)
    e = Einstellungen()
    e.server.praxis_name = "Ordination Heidler"
    return e


def _zertifikat(k: Kern, neu: bool = False) -> Path:
    ordner = k.daten / "tls"
    ablauf = tls.zertifikat_ablauf(ordner / "server.pem")
    if neu or ablauf is None or ablauf < k.uhr.jetzt() + timedelta(days=30):
        tls.erzeuge(ordner, _hostnamen())
    return ordner


def _server(k: Kern, testmodus: bool, nur_lokal: bool) -> Any:
    """uvicorn mit Chairside-Worker, Spracherkennung, Brücke in die Kartei und SMS-Erinnerung als Threads."""
    import uvicorn

    from chairside.asr_live import AsrLive
    from chairside.logfilter import richte_ein
    from chairside.worker import Worker

    e = k.e.server
    ordner = _zertifikat(k)
    app = erzeuge_app(
        k, tls.ca_fingerabdruck(ordner / "ca.pem"), f"https://{_hostnamen()[2]}:{e.port}", testmodus
    )
    Worker(k.zweitverbindung(), "worker-eingebaut").starte_thread()
    AsrLive(k.zweitverbindung()).starte_thread()
    Bruecke(k.zweitverbindung()).starte_thread()
    sms.Erinnerungen(k.zweitverbindung(), sms.simuliert if testmodus else sms.websms).starte_thread()
    richte_ein()
    logging.getLogger().addHandler(fehler.Protokollfaenger(app.state.fehler))
    return uvicorn.Server(uvicorn.Config(
        app, host="127.0.0.1" if nur_lokal else e.host, port=e.port, ssl_certfile=str(ordner / "server.pem"),
        ssl_keyfile=str(ordner / "server.key"), log_config=None, access_log=False,
    ))  # fmt: skip


def _testdaten(k: Kern) -> None:
    """Erfundene Personen, runde Fantasiepreise und Termine für heute."""
    from chairside.auth import Sitzung
    from ordi import kartei, patienten, plaene, termine

    e = k.e.server
    with Transaktion(k.conn):
        arzt = auth.lege_benutzer_an(k.conn, k.uhr, e, "Dr. Platzhalter A", TEST_ARZT[0], ["arzt"], TEST_ARZT[1], "system:test")  # fmt: skip
        auth.lege_benutzer_an(k.conn, k.uhr, e, "Assistenz Platzhalter B", TEST_ASSISTENZ[0], ["assistenz", "verwaltung"],
                              TEST_ASSISTENZ[1], "system:test")  # fmt: skip
        raeume = ["R1", "R2"]
        for rid, name in zip(raeume, ("Raum 1", "Raum 2"), strict=True):
            k.conn.execute("INSERT INTO raum (id, name) VALUES (?,?)", (rid, name))
        k.conn.execute("UPDATE ordi_leistung SET preis_cent = 5000 WHERE abrechnung = 'P'")
        k.conn.execute("UPDATE ordi_leistung SET preis_cent = 50000 WHERE symbol IN ('krone','implantat','brueckenglied')")  # fmt: skip
    s = Sitzung("test", arzt, TEST_ARZT[0], ["arzt", "admin"], "test", "mac", None, "pin")
    personen = [
        {"nachname": "Muster", "vorname": "Anna", "geburtsdatum": "1960-10-01", "versicherung": "Platzhalterkasse",
         "strasse": "Musterweg 1", "plz": "0000", "ort": "Musterort", "allergien": "Platzhalter-Allergie",
         "erkrankungen": "Platzhalter-Erkrankung", "medikamente": "Platzhalter-Medikament"},
        {"nachname": "Beispiel", "vorname": "Bernd", "geburtsdatum": "1984-03-12", "versicherung": "Privat"},
        {"nachname": "Platzhalter", "vorname": "Clara", "geburtsdatum": "2015-07-30", "versicherung": "Platzhalterkasse"},
    ]  # fmt: skip
    ids = [patienten.anlegen(k, s, p)["id"] for p in personen]
    alt = (basis.heute(k) - timedelta(days=200)).isoformat()
    kartei.eintragen(k, s, ids[0], [
        *({"art": "status", "zahn": z, "code": "fehlt", "datum": alt} for z in ("18", "28", "38", "48", "46")),
        {"art": "status", "zahn": "16", "code": "krone", "datum": alt},
        {"art": "status", "zahn": "36", "flaechen": "MO", "code": "karies", "datum": alt},
        {"code": "Kon", "datum": alt}, {"code": "MHyg", "datum": alt},
        {"code": "K2", "zahn": "25", "flaechen": "OD", "datum": alt},
        {"code": "W1", "zahn": "11", "datum": alt},
    ])  # fmt: skip
    plan = plaene.anlegen(k, s, ids[0], "Implantat 46")
    plaene.positionen_dazu(k, s, plan, [{"code": "Impl", "zahn": "46"}, {"code": "VKK", "zahn": "46"}])
    for i, (art, von, bis) in enumerate((("behandlung", "08:00", "08:45"), ("kontrolle", "09:00", "09:30"), ("mundhygiene", "10:00", "11:00"))):  # fmt: skip
        termine.speichern(k, s, {"datum": basis.heute(k).isoformat(), "von": von, "bis": bis, "raum_id": raeume[i % 2],
                                 "patient_id": ids[i], "behandler_id": arzt, "art_id": art})  # fmt: skip


def testmodus(e: Einstellungen, daten: Path, neu: bool, echtes_modell: bool) -> int:
    from chairside.extraktion.llm import FakeLlm

    if neu and daten.exists():
        if not (daten / "chairside.db").exists():
            raise ValueError(f"{daten} ist kein Datenordner dieses Programms, wird nicht gelöscht")
        shutil.rmtree(daten)
    fabrik = (
        None if echtes_modell else (lambda: FakeLlm(str(BEISPIELE / "rollenspiel-04.modellantwort.json")))
    )
    k = Kern.oeffne(e, daten, llm_fabrik=fabrik)
    basis.migriere(k.conn)
    if k.conn.execute("SELECT 1 FROM benutzer").fetchone() is None:
        ersteinrichtung(k, *TEST_ADMIN)
        _testdaten(k)
    server = _server(k, testmodus=True, nur_lokal=True)
    code = notfall_kopplungscode(k, TEST_ADMIN[0])
    print(
        f"\n═══ Testmodus mit erfundenen Daten ═══\nAdresse:         https://localhost:{e.server.port}\n"
        f"Kopplungscode:   {code}  (gilt {e.server.kopplungscode_min} Minuten)\n"
        f"Ärztin/Arzt:     {TEST_ARZT[0]}, PIN {TEST_ARZT[1]}\nAssistenz:       {TEST_ASSISTENZ[0]}, PIN {TEST_ASSISTENZ[1]}\n"
        f"Verwaltung:      {TEST_ADMIN[0]}, PIN {TEST_ADMIN[1]}\nBeenden:         Strg+C\n",
        flush=True,
    )
    _laufe(server)
    return 0


def _laufe(server: Any) -> None:
    try:
        server.run()
    finally:
        server.config.app.state.fehler.warte()  # der letzte Fehler vor dem Ende ist oft der wichtigste


def sichern(k: Kern, ziel: Path, behalten: int) -> Path:
    """Vollständige Kopie im laufenden Betrieb: Datenbank und verschlüsselte Dokumente. OHNE Hauptschlüssel."""
    ordner = ziel / f"ordi-{k.uhr.jetzt().astimezone(auth.WIEN):%Y%m%d-%H%M%S}"
    entwurf = ziel / (ordner.name + ".unfertig")
    entwurf.mkdir(parents=True)
    kopie = sqlite3.connect(entwurf / "chairside.db")
    try:
        k.conn.backup(kopie)
        if kopie.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Die Kopie der Datenbank ist fehlerhaft")
    finally:
        kopie.close()
    if (k.daten / "dokumente").exists():
        shutil.copytree(k.daten / "dokumente", entwurf / "dokumente")
    entwurf.rename(ordner)  # erst jetzt gilt sie als fertig
    fertige = sorted(p for p in ziel.glob("ordi-????????-??????") if p.is_dir())
    for alt in fertige[: max(0, len(fertige) - behalten)]:
        shutil.rmtree(alt)
    return ordner


def main(argv: list[str] | None = None) -> int:
    for strom in (sys.stdout, sys.stderr):  # Windows-Konsole und Umleitungen: Umlaute als UTF-8
        with contextlib.suppress(AttributeError, ValueError):
            strom.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    p = argparse.ArgumentParser(prog="ordi", description="Ordinationssoftware Heidler")
    p.add_argument("--config", help="Einstellungsdatei (Standard: ordi.toml im aktuellen Ordner)")
    p.add_argument("--daten", help="Datenordner")
    sub = p.add_subparsers(dest="was", required=True)
    x = sub.add_parser("init", help="Datenbank, Schlüssel, Zertifikat und ersten Admin anlegen")
    x.add_argument("--kuerzel", default="ADMIN")
    x.add_argument("--pin", help="nur für Skripte, sonst wird gefragt")
    sub.add_parser("start", help="Server starten")
    x = sub.add_parser("testmodus", help="Ausprobieren mit erfundenen Daten, nur auf diesem Rechner")
    x.add_argument("--neu", action="store_true", help="Testdaten vorher löschen")
    x.add_argument(
        "--echtes-modell", action="store_true", help="eingestelltes Sprachmodell statt Beispielantwort"
    )
    x = sub.add_parser("kopplungscode", help="Code, um einen Arbeitsplatz zu koppeln")
    x.add_argument("--kuerzel", default="ADMIN")
    sub.add_parser("zertifikat", help="Server-Zertifikat neu ausstellen, z. B. nach neuem Rechnernamen")
    x = sub.add_parser("sichern", help="Sicherung anlegen (ohne Hauptschlüssel)")
    x.add_argument("--ziel", required=True)
    x.add_argument("--behalten", type=int, default=30)
    sub.add_parser("fehler", help="Offene Fehler anzeigen, falls die Oberfläche nicht geht")
    a = p.parse_args(argv)
    try:
        e = _einstellungen(a.config)
        if a.was == "testmodus":
            return testmodus(e, Path(a.daten or "daten/testmodus").resolve(), a.neu, a.echtes_modell)
        daten = Path(a.daten or e.server.daten_ordner).resolve()
        if a.was != "init" and not (daten / "chairside.db").exists():
            raise ValueError(f"In {daten} ist noch nichts eingerichtet. Zuerst: ordi init")
        k = Kern.oeffne(e, daten)
        basis.migriere(k.conn)
        if a.was == "init":
            pin = _pin(a, f"PIN für {a.kuerzel} ({e.server.pin_laenge} Ziffern): ")
            code = ersteinrichtung(k, a.kuerzel, pin)
            _zertifikat(k)
            print(f"Eingerichtet in {k.daten}\nKopplungscode für den ersten Arbeitsplatz: {code}")
        elif a.was == "kopplungscode":
            print(f"Kopplungscode: {notfall_kopplungscode(k, a.kuerzel)}")
        elif a.was == "zertifikat":
            print(f"Neues Zertifikat in {_zertifikat(k, neu=True)}. Bitte den Server neu starten.")
        elif a.was == "sichern":
            try:
                print(f"Gesichert: {sichern(k, Path(a.ziel).resolve(), max(1, a.behalten))}")
            except Exception as exc:
                c = fehler.code("sicherung_fehler")
                sammler = fehler.Sammler(k.daten / "chairside.db", k.uhr, __version__)
                sammler.melden(c.schluessel, "hintergrund", typ=type(exc).__name__, spur=fehler.spur(exc.__traceback__))  # fmt: skip
                sammler.warte()
                raise RuntimeError(f"{c.nummer} {c.titel} ({exc}). {c.hilfe}") from exc
        elif a.was == "fehler":
            offen = [f for f in fehler.liste(k) if f["status"] == "offen"]
            print("\n".join(fehler.als_text(f) for f in offen) or "Keine offenen Fehler")
        elif a.was == "start":
            print(f"Server läuft auf Port {e.server.port}", file=sys.stderr, flush=True)
            threading.current_thread().name = "ordi"
            _laufe(_server(k, testmodus=False, nur_lokal=False))
    except (ValueError, RuntimeError) as exc:
        print(f"Fehler: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
