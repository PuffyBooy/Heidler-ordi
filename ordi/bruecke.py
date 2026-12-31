"""Chairside → Kartei. Gibt die Ärztin oder der Arzt einen Eintrag frei (am PC oder am iPad), steht er kurz
danach in der Kartei: der freigegebene Text als eine Zeile und jede bestätigte Leistung als eigene Zeile.
Das Kopieren in eine fremde Ordinationssoftware fällt weg.

Erst wenn die Zeilen geschrieben sind, gilt die Übergabe als erledigt und Chairside löscht das Audio,
alles in einer Transaktion.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from typing import Any

from chairside import audit
from chairside.aufgaben import behandlungstag
from chairside.behandlung import _entwurf, _leistungen, loesche_audio
from chairside.db import Transaktion
from chairside.kartei import kartei_text
from chairside.kern import Kern
from chairside.zustand import wechsel
from ordi import vorschlaege
from ordi.kartei import FLAECHEN, schreibe_zeile

log = logging.getLogger(__name__)
AKTEUR = "system:ordi"


def _flaechen(inhalt: dict[str, Any], quelle_pfad: str | None) -> str:
    """Flächen der Therapie, aus der Chairside die Leistung abgeleitet hat."""
    m = re.search(r"therapie\D*(\d+)", quelle_pfad or "")
    therapien = inhalt.get("therapie") or []
    if not m or int(m[1]) >= len(therapien):
        return ""
    return "".join(f for f in therapien[int(m[1])].get("flaechen") or [] if f in FLAECHEN)


def _uebernimm(k: Kern, bid: str) -> None:
    b = k.conn.execute("SELECT * FROM behandlung WHERE id = ?", (bid,)).fetchone()
    if b["status"] not in ("uebergabe", "uebergabe_fehler"):
        return
    if not k.conn.execute("SELECT 1 FROM ordi_kartei WHERE behandlung_id = ?", (bid,)).fetchone():
        _, inhalt = _entwurf(k, bid)
        basis: dict[str, Any] = {
            "datum_": behandlungstag(b).isoformat(), "behandler_id": b["behandler_id"], "quelle": "chairside",
            "behandlung_id": bid,
        }  # fmt: skip
        leer = {"zahn": "", "flaechen": "", "code": "", "begruendung": ""}
        schreibe_zeile(k, b["patient_id"], AKTEUR, "text", {**leer, "text": kartei_text(inhalt)}, abrechnung=None,
                       betrag_cent=0, **basis)  # fmt: skip
        katalog = {
            r["chairside"]: r
            for r in k.conn.execute("SELECT * FROM ordi_leistung WHERE chairside != '' AND aktiv = 1")
        }
        for x in _leistungen(k, bid, nur_gueltige=True):
            r = katalog.get(x["position"])
            zeile = {**leer, "zahn": x["zahn_fdi"] or "", "flaechen": "" if r and not r["flaechen"] else _flaechen(inhalt, x["quelle_pfad"]),
                     "code": r["code"] if r else x["position"],
                     "text": r["name"] if r else f"{x['position']} (im Leistungskatalog nicht zugeordnet)"}  # fmt: skip
            for _ in range(x["anzahl"]):
                schreibe_zeile(k, b["patient_id"], AKTEUR, "leistung", zeile,
                               abrechnung=r["abrechnung"] if r else "P", betrag_cent=r["preis_cent"] if r else 0,
                               **basis)  # fmt: skip
        vorschlaege.anlegen(k, b, inhalt)
    k.conn.execute(
        "UPDATE uebergabe SET adapter = 'ordi', status = 'ok', aktualisiert_am = ? WHERE behandlung_id = ?",
        (k.uhr.iso(), bid),
    )
    wechsel(k.conn, k.uhr, bid, "uebertragen", AKTEUR)
    audit.schreibe(k.conn, k.uhr, AKTEUR, "uebergabe_bestaetigt", "behandlung", bid, {"adapter": "ordi"})
    loesche_audio(k, bid, AKTEUR, "uebertragen")
    k.ereignis(f"raum:{b['raum_id']}", "uebergabe_status", {"behandlung_id": bid, "status": "uebertragen"})


def uebernimm_freigegebene(k: Kern) -> int:
    """Holt alle freigegebenen, noch nicht übertragenen Behandlungen in die Kartei."""
    offen = [
        r["behandlung_id"]
        for r in k.conn.execute(
            "SELECT u.behandlung_id FROM uebergabe u JOIN behandlung b ON b.id = u.behandlung_id"
            " WHERE u.status = 'wartet' AND b.status IN ('uebergabe','uebergabe_fehler')"
        )
    ]
    n = 0
    for bid in offen:
        try:
            with Transaktion(k.conn):
                _uebernimm(k, bid)
            n += 1
        except Exception as exc:  # noqa: BLE001 – eine kaputte Behandlung darf die anderen nicht aufhalten
            log.warning("uebernahme_fehler", extra={"behandlung_id": bid, "fehler_code": type(exc).__name__})
            k.conn.execute(
                "UPDATE uebergabe SET versuche = versuche + 1, meldung = ?, aktualisiert_am = ?,"
                " status = CASE WHEN versuche + 1 >= 5 THEN 'fehler' ELSE status END WHERE behandlung_id = ?",
                (type(exc).__name__, k.uhr.iso(), bid),
            )
    return n


def fehlgeschlagene(k: Kern) -> list[str]:
    return [
        r["behandlung_id"]
        for r in k.conn.execute(
            "SELECT u.behandlung_id FROM uebergabe u JOIN behandlung b ON b.id = u.behandlung_id"
            " WHERE u.status = 'fehler' AND b.status IN ('uebergabe','uebergabe_fehler')"
        )
    ]


def nochmal(k: Kern) -> int:
    """Nach einem Fehler von Hand erneut versuchen (Knopf in den Freigaben)."""
    k.conn.execute("UPDATE uebergabe SET status = 'wartet', versuche = 0 WHERE status = 'fehler'")
    return uebernimm_freigegebene(k)


class Bruecke:
    """Läuft als Thread im Server, mit eigener Datenbankverbindung."""

    def __init__(self, k: Kern, takt_s: float = 1.0) -> None:
        self.k, self.takt_s, self.stopp = k, takt_s, threading.Event()

    def laufe(self) -> None:
        naechster_loeschlauf = 0.0
        while not self.stopp.wait(self.takt_s):
            try:
                if time.monotonic() >= naechster_loeschlauf:
                    naechster_loeschlauf = time.monotonic() + 3600
                    vorschlaege.loeschlauf(self.k)
                uebernimm_freigegebene(self.k)
            except Exception:  # noqa: BLE001
                log.exception("bruecke_schleife")

    def starte_thread(self) -> threading.Thread:
        t = threading.Thread(target=self.laufe, name="ordi-bruecke", daemon=True)
        t.start()
        return t
