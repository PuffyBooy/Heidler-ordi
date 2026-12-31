"""Fehler-Tracking: feste Codes (`fehlercodes.csv`), Sammeln am Server, Liste für die Verwaltung.

Alles bleibt in der Datenbank der Ordination. Gespeichert werden nur Code, Fehlertyp, Stelle im Programm,
Aufruf als Muster (`/patienten/{pid}`), Arbeitsplatz und Zeit. Fehlermeldungen selbst nie: Python und
JavaScript schreiben dort gern Eingaben hinein, also womöglich Patientendaten.
"""

from __future__ import annotations

import csv
import errno
import hashlib
import json
import logging
import re
import secrets
import sqlite3
import threading
from collections import deque
from contextlib import closing
from dataclasses import dataclass
from datetime import timedelta
from functools import cache
from importlib import resources
from pathlib import Path
from types import TracebackType
from typing import Any

from pydantic import BaseModel, Field

from chairside import audit, db
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import Uhr
from ordi.basis import rolle

log = logging.getLogger(__name__)

AUFHEBEN_TAGE = 90
VORFAELLE_JE_FEHLER = 20
HOECHSTENS = 500  # verschiedene Fehler; danach fallen die ältesten weg
_WARTESCHLANGE = 200
_ZEICHEN = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"  # ohne 0/O und 1/I, damit man sie vorlesen kann
_WURZEL = Path(__file__).resolve().parent.parent


# ── Codes ────────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Code:
    nummer: str  # „OH-2104“, bleibt für immer gleich
    schluessel: str  # Name im Programm, `Problem.code`
    stufe: str  # hinweis = Bedienung, wird nicht gesammelt; warnung und fehler schon
    titel: str
    hilfe: str


@cache
def katalog() -> dict[str, Code]:
    text = resources.files(__package__).joinpath("fehlercodes.csv").read_text(encoding="utf-8")
    zeilen = csv.DictReader(text.splitlines(), delimiter=";")
    return {
        z["schluessel"]: Code(f"OH-{z['nummer']}", z["schluessel"], z["stufe"], z["titel"], z["hilfe"])
        for z in zeilen
    }


def code(schluessel: str) -> Code:
    return katalog().get(schluessel) or katalog()["server_fehler"]


def codeliste() -> list[dict[str, str]]:
    return [
        {"nummer": c.nummer, "schluessel": c.schluessel, "stufe": c.stufe, "titel": c.titel, "hilfe": c.hilfe}
        for c in katalog().values()
    ]


_SQLITE = {
    sqlite3.SQLITE_BUSY: "datenbank_gesperrt",
    sqlite3.SQLITE_LOCKED: "datenbank_gesperrt",
    sqlite3.SQLITE_FULL: "platte_voll",
    sqlite3.SQLITE_CORRUPT: "datenbank_beschaedigt",
    sqlite3.SQLITE_NOTADB: "datenbank_beschaedigt",
    sqlite3.SQLITE_IOERR: "dateizugriff",
    sqlite3.SQLITE_READONLY: "dateizugriff",
    sqlite3.SQLITE_CANTOPEN: "dateizugriff",
}


def schluessel_fuer(exc: BaseException, sonst: str = "server_fehler") -> str:
    """Ordnet eine unerwartete Ausnahme einem Code zu, bei dem man etwas tun kann."""
    if isinstance(exc, sqlite3.Error):
        return _SQLITE.get(getattr(exc, "sqlite_errorcode", 0) & 0xFF, sonst)
    if isinstance(exc, ConnectionError | TimeoutError):
        return sonst  # auch OSError, hat aber nichts mit Dateien zu tun
    if isinstance(exc, OSError):
        voll = exc.errno == errno.ENOSPC or getattr(exc, "winerror", None) == 112
        return "platte_voll" if voll else "dateizugriff"
    if type(exc).__name__ in ("InvalidTag", "SchluesselFehlt"):
        return "entschluesselung"
    return sonst


def spur(tb: TracebackType | None) -> list[str]:
    """Nur eigene Dateien, Zeilen und Funktionsnamen, z. B. `ordi/kartei.py:120 eintragen`."""
    erg = []
    while tb is not None:
        c = tb.tb_frame.f_code
        try:
            datei = Path(c.co_filename).resolve().relative_to(_WURZEL).as_posix()
        except ValueError:
            datei = ""
        if datei.startswith(("ordi/", "chairside/")):
            erg.append(f"{datei}:{tb.tb_lineno} {c.co_name}")
        tb = tb.tb_next
    return erg[-12:]


# ── Sammeln ──────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Meldung:
    schluessel: str
    quelle: str
    typ: str
    aufruf: str
    ort: str
    spur: list[str]
    geraet_id: str | None
    anzahl: int
    vorfall: str
    zeit: str
    alt: str

    @property
    def id(self) -> str:
        """Gleicher Code, Typ und gleiche Stelle ohne Zeilennummer = derselbe Fehler, auch nach einem Update."""
        merkmal = "|".join((self.schluessel, self.quelle, self.typ, self.aufruf, self.ort))
        return hashlib.sha256(merkmal.encode()).hexdigest()[:16]


class Sammler:
    """Nimmt Meldungen aus jedem Thread an und schreibt sie mit eigener Verbindung in einem eigenen Thread.
    Wer meldet, wartet nie und kann mitten in einer Transaktion stecken."""

    def __init__(self, datenbank: Path, uhr: Uhr, version: str) -> None:
        self.datenbank, self.uhr, self.version = datenbank, uhr, version
        self._offen: deque[Meldung] = deque(maxlen=_WARTESCHLANGE)
        self._sperre = threading.Lock()
        self._leer = threading.Event()
        self._leer.set()

    def melden(
        self,
        schluessel: str,
        quelle: str = "server",
        *,
        typ: str = "",
        aufruf: str = "",
        ort: str = "",
        spur: list[str] | None = None,
        geraet_id: str | None = None,
        anzahl: int = 1,
    ) -> str:
        """Liefert die Vorfallnummer, die auch am Bildschirm steht."""
        vorfall = "".join(secrets.choice(_ZEICHEN) for _ in range(6))
        spur = spur or []
        if not ort and spur:
            stelle, _, funktion = spur[-1].partition(" ")
            ort = f"{stelle.rsplit(':', 1)[0]} {funktion}".strip()
        m = Meldung(schluessel, quelle, typ, aufruf, ort, spur, geraet_id, anzahl, vorfall, self.uhr.iso(),
                    self.uhr.iso(-timedelta(days=AUFHEBEN_TAGE)))  # fmt: skip
        # Steht damit auch in server.log, falls gerade die Datenbank das Problem ist
        log.warning("vorfall", extra={"fehler_code": code(schluessel).nummer, "vorfall": vorfall})
        with self._sperre:
            self._offen.append(m)
            if self._leer.is_set():
                self._leer.clear()
                threading.Thread(target=self._leeren, name="ordi-fehler", daemon=True).start()
        return vorfall

    def ausnahme(self, exc: BaseException, quelle: str = "server", sonst: str = "server_fehler", *,
                 aufruf: str = "", ort: str = "", geraet_id: str | None = None) -> tuple[str, str]:  # fmt: skip
        """Meldet eine unerwartete Ausnahme genau einmal, auch wenn sie mehrere Stellen durchläuft."""
        schon: tuple[str, str] | None = getattr(exc, "_ordi_vorfall", None)
        if schon:
            return schon
        schluessel = schluessel_fuer(exc, sonst)
        vorfall = self.melden(schluessel, quelle, typ=type(exc).__name__, aufruf=aufruf, ort=ort,
                              spur=spur(exc.__traceback__), geraet_id=geraet_id)  # fmt: skip
        exc._ordi_vorfall = (schluessel, vorfall)  # type: ignore[attr-defined]
        return schluessel, vorfall

    def warte(self, sekunden: float = 5) -> bool:
        return self._leer.wait(sekunden)

    def _leeren(self) -> None:
        while True:
            with self._sperre:
                if not self._offen:
                    self._leer.set()
                    return
                stapel = list(self._offen)
                self._offen.clear()
            try:
                # Verbindung nur kurz offen: Fehler sind selten, und Windows sperrt offene Dateien
                with closing(db.oeffne(self.datenbank)) as conn, Transaktion(conn):
                    for m in stapel:
                        _schreibe(conn, m, self.version)
                    _raeume_auf(conn, stapel[-1].alt)
            except Exception:  # noqa: BLE001 – das Tracking darf nie selbst zum Problem werden
                log.exception("fehler_nicht_gespeichert", extra={"anzahl": len(stapel)})


def _schreibe(conn: sqlite3.Connection, m: Meldung, version: str) -> None:
    conn.execute(
        "INSERT INTO ordi_fehler (id, schluessel, quelle, typ, aufruf, ort, spur, version, anzahl, zuerst, zuletzt)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET spur = excluded.spur,"
        " version = excluded.version, anzahl = anzahl + excluded.anzahl, zuletzt = excluded.zuletzt,"
        " wieder = wieder OR status = 'erledigt', status = 'offen', erledigt_am = NULL",
        (m.id, m.schluessel, m.quelle, m.typ, m.aufruf, m.ort, json.dumps(m.spur), version, m.anzahl, m.zeit, m.zeit),
    )  # fmt: skip
    conn.execute(
        "INSERT INTO ordi_fehler_vorfall (vorfall, fehler_id, zeitpunkt, geraet_id) VALUES (?,?,?,?)",
        (m.vorfall, m.id, m.zeit, m.geraet_id),
    )
    conn.execute(
        "DELETE FROM ordi_fehler_vorfall WHERE fehler_id = ? AND vorfall NOT IN (SELECT vorfall FROM"
        " ordi_fehler_vorfall WHERE fehler_id = ? ORDER BY zeitpunkt DESC, rowid DESC LIMIT ?)",
        (m.id, m.id, VORFAELLE_JE_FEHLER),
    )


def _raeume_auf(conn: sqlite3.Connection, alt: str) -> None:
    conn.execute("DELETE FROM ordi_fehler WHERE zuletzt < ?", (alt,))
    conn.execute(
        "DELETE FROM ordi_fehler WHERE id NOT IN (SELECT id FROM ordi_fehler ORDER BY zuletzt DESC LIMIT ?)",
        (HOECHSTENS,),
    )


# ── Hintergrunddienste ───────────────────────────────────────────────────
_DIENSTE = {
    "asr_fehler": "spracherkennung_fehler",
    "job_fehler": "auftrag_fehler",
    "uebernahme_fehler": "uebernahme_fehler",
    "vorschlag_fehler": "vorschlag_fehler",
    "sms_zugang_abgelehnt": "sms_zugang_abgelehnt",
    "sms_nicht_erreichbar": "sms_nicht_erreichbar",
    "sms_abgelehnt": "sms_abgelehnt",
    "sms_unklar": "sms_unklar",
    "sms_verpasst": "sms_verpasst",
}


class Protokollfaenger(logging.Handler):
    """Holt Fehler der Hintergrunddienste aus dem technischen Log. So muss `chairside/` nichts vom Tracking
    wissen. Meldungstexte werden nur als feste Namen gelesen, nie gespeichert."""

    def __init__(self, sammler: Sammler) -> None:
        super().__init__(logging.WARNING)
        self.sammler = sammler

    def emit(self, record: logging.LogRecord) -> None:
        if record.name == log.name:
            return
        try:
            self._melden(record)
        except Exception:  # noqa: BLE001
            self.handleError(record)

    def _melden(self, r: logging.LogRecord) -> None:
        if isinstance(r.msg, str) and (schluessel := _DIENSTE.get(r.msg)):
            typ = str(getattr(r, "fehler_code", ""))
            if schluessel == "auftrag_fehler":
                if getattr(r, "status", "") == "tot":
                    schluessel = "auftrag_aufgegeben"
                elif typ == "LlmFehler":
                    schluessel = "sprachmodell_fehler"
            self.sammler.melden(schluessel, "hintergrund", typ=typ, ort=r.name)
        elif r.levelno >= logging.ERROR:
            exc = r.exc_info[1] if r.exc_info else r.msg if isinstance(r.msg, BaseException) else None
            sonst = "hintergrund_fehler"
            if r.name == "uvicorn.error" and isinstance(r.msg, OSError):
                # Port belegt oder gesperrt: uvicorn meldet das selbst und beendet sich
                self.sammler.melden("start_fehler", typ=type(r.msg).__name__, ort=r.name)
            elif exc is not None:
                self.sammler.ausnahme(exc, "hintergrund", sonst)
            else:
                self.sammler.melden(sonst, "hintergrund", ort=r.name)


# ── Oberfläche ───────────────────────────────────────────────────────────
_STELLE = re.compile(r"[\w-]{1,40}\.js:\d{1,6}( [\w.$<>]{1,60})?")


class FehlerMeldung(BaseModel):
    """Was der Browser meldet. Nur feste Formen, damit kein freier Text in die Liste kommt."""

    schluessel: str = Field(pattern=r"^[a-z_]{1,40}$")
    typ: str = Field("", pattern=r"^\w{0,40}$")
    bereich: str = Field("", pattern=r"^[a-z]{0,20}$")
    spur: list[str] = Field(default_factory=list, max_length=8)
    anzahl: int = Field(1, ge=1, le=1000)


def aus_oberflaeche(sammler: Sammler, s: Sitzung, m: FehlerMeldung) -> str:
    c = katalog().get(m.schluessel)
    schluessel = m.schluessel if c and c.nummer.startswith("OH-80") else "oberflaeche_fehler"
    # im Browser steht die Fehlerstelle oben, am Server unten
    stellen = [x for x in reversed(m.spur) if _STELLE.fullmatch(x)]
    return sammler.melden(schluessel, "oberflaeche", typ=m.typ, aufruf=m.bereich and f"Bereich {m.bereich}",
                          spur=stellen, geraet_id=s.geraet_id, anzahl=m.anzahl)  # fmt: skip


# ── Verwaltung ───────────────────────────────────────────────────────────
def anzahl_offen(k: Kern) -> int:
    return int(k.conn.execute("SELECT COUNT(*) FROM ordi_fehler WHERE status = 'offen'").fetchone()[0])


def liste(k: Kern) -> list[dict[str, Any]]:
    vorfaelle: dict[str, list[dict[str, Any]]] = {}
    for v in k.conn.execute(
        "SELECT v.*, g.name AS platz FROM ordi_fehler_vorfall v LEFT JOIN geraet g ON g.id = v.geraet_id"
        " ORDER BY v.zeitpunkt DESC, v.rowid DESC"
    ):
        vorfaelle.setdefault(v["fehler_id"], []).append(
            {"vorfall": v["vorfall"], "zeitpunkt": v["zeitpunkt"], "platz": v["platz"] or ""}
        )
    erg = []
    for r in k.conn.execute("SELECT * FROM ordi_fehler ORDER BY status = 'erledigt', zuletzt DESC"):
        c = code(r["schluessel"])
        erg.append({**dict(r), "spur": json.loads(r["spur"]), "wieder": bool(r["wieder"]), "nummer": c.nummer,
                    "stufe": c.stufe, "titel": c.titel, "hilfe": c.hilfe, "vorfaelle": vorfaelle.get(r["id"], [])})  # fmt: skip
    return erg


def erledigen(k: Kern, s: Sitzung, fehler_id: str, erledigt: bool) -> None:
    rolle(s, "admin")
    with Transaktion(k.conn):
        n = k.conn.execute(
            "UPDATE ordi_fehler SET status = ?, erledigt_am = ?, wieder = 0 WHERE id = ?",
            ("erledigt" if erledigt else "offen", k.uhr.iso() if erledigt else None, fehler_id),
        ).rowcount
        if not n:
            raise nicht_gefunden("Fehler")
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "fehler_erledigt" if erledigt else "fehler_wieder_offen",
                       "fehler", fehler_id, geraet_id=s.geraet_id)  # fmt: skip


def als_text(f: dict[str, Any]) -> str:
    """Eine Zeile für die Konsole am Server (`ordi fehler`)."""
    zuletzt = f["vorfaelle"][0]["vorfall"] if f["vorfaelle"] else "-"
    stelle = " · ".join(x for x in (f["typ"], f["aufruf"], f["ort"]) if x)
    return f"{f['nummer']}  {f['anzahl']:>4}×  {f['zuletzt'][:16].replace('T', ' ')} UTC  {zuletzt}  {f['titel']}\n         {stelle}"
