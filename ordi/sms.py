"""Terminerinnerung per SMS über websms (LINK Mobility Austria, Nachfolger von sms.at).

Das ist die einzige Stelle, an der das Programm Daten nach außen schickt: Mobilnummer und Text mit Datum und
Uhrzeit, nie Name, Behandlung oder Notiz. Nur mit eingetragener Einwilligung (Stammdaten).

Lieber keine SMS als eine doppelte oder falsche: Jeder Versand wird vorher in `ordi_sms` vermerkt. Ist danach
unklar, ob der Dienst ihn angenommen hat, wird nicht wiederholt, sondern der Empfang sieht es im Termin.
"""

from __future__ import annotations

import logging
import re
import threading
import time as uhrwerk
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from typing import Any

import httpx

from chairside import audit
from chairside.auth import WIEN, Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem
from chairside.kern import Kern
from chairside.zeit import aus_iso, iso, ulid
from ordi import fehler
from ordi.basis import einstellungen, rolle
from ordi.patienten import Verzeichnis

log = logging.getLogger(__name__)
AKTEUR = "system:ordi"
ADRESSE = "https://api.linkmobility.eu/rest/smsmessaging/text"

SPAETESTENS = timedelta(hours=3)  # knapper vor dem Termin hilft eine Erinnerung nicht mehr
RESERVE = timedelta(hours=1)  # so lange vor Ende der Sendezeit, damit Wiederholungen noch hineinpassen
AUFHEBEN_TAGE = 90
WOCHENTAGE = ("Mo", "Di", "Mi", "Do", "Fr", "Sa", "So")
PLATZHALTER = ("datum", "uhrzeit", "ordination", "telefon")
# Zeichen, mit denen 160 in eine SMS passen (GSM 03.38, ohne die seltenen griechischen). Mit anderen sind es nur 70.
_GSM = frozenset(
    "@£$¥èéùìòÇ\nØø\rÅå_ÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
)


# ── Nummer, Text, Zeitpunkt ──────────────────────────────────────────────
def nummer(d: dict[str, str]) -> str | None:
    """Mobilnummer als 436641234567. Mit Zusätzen wie „(Tochter)“ oder am Festnetz lieber keine."""
    for feld in ("mobil", "telefon"):
        if n := nummer_aus(d.get(feld, "")):
            return n
    return None


def nummer_aus(roh: str) -> str | None:
    roh = roh.strip().replace("(0)", "")
    if not re.fullmatch(r"\+?[\d\s/().-]+", roh):
        return None
    z = re.sub(r"\D", "", roh)
    if not roh.startswith("+"):
        if z.startswith("00"):
            z = z[2:]
        elif z.startswith("0"):
            z = "43" + z[1:]
        else:
            return None
    if z.startswith("43"):
        return z if re.fullmatch(r"436[5-9]\d{6,11}", z) else None
    return z if re.fullmatch(r"[1-9]\d{7,14}", z) else None


def text(e: dict[str, Any], beginn: datetime) -> str:
    b = beginn.astimezone(WIEN)
    werte = {"datum": f"{WOCHENTAGE[b.weekday()]}, {b:%d.%m.%Y}", "uhrzeit": f"{b:%H:%M}",
             "ordination": e["praxis_name"], "telefon": e["telefon"]}  # fmt: skip
    return re.sub(r"\{(\w+)\}", lambda m: str(werte.get(m[1], m[0])), e["sms_text"]).strip()


def faellig(beginn: datetime, e: dict[str, Any]) -> datetime:
    """So viele Stunden vorher wie eingestellt. Fällt das in die Nacht, dann am Abend davor, nie später:
    Sonst bliebe bei frühen Terminen zu wenig Zeit zum Absagen."""
    t = (beginn - timedelta(hours=e["sms_stunden"])).astimezone(WIEN)
    tag = t.date() - timedelta(days=1) if t.time() < time.fromisoformat(e["sms_von"]) else t.date()
    abends = datetime.combine(tag, time.fromisoformat(e["sms_bis"]), tzinfo=WIEN) - RESERVE
    return min(t, abends)


def sendezeit(jetzt: datetime, e: dict[str, Any]) -> bool:
    return bool(e["sms_von"] <= f"{jetzt.astimezone(WIEN):%H:%M}" < e["sms_bis"])


def pruefe_einstellungen(k: Kern, e: dict[str, Any], simuliert: bool) -> None:
    """Vor dem Speichern, mit allen Einstellungen. Ausgeschaltet stört nichts davon."""

    def nein(was: str) -> Problem:
        return Problem(422, "einstellung_ungueltig", was)

    if not 12 <= e["sms_stunden"] <= 168:
        raise nein("Die Erinnerung geht 12 bis 168 Stunden vorher")
    try:
        von, bis = time.fromisoformat(e["sms_von"]), time.fromisoformat(e["sms_bis"])
        spanne = datetime.combine(datetime.min, bis) - datetime.combine(datetime.min, von)
    except ValueError as exc:
        raise nein("Die Sendezeit ist ungültig") from exc
    if not (re.fullmatch(r"\d\d:\d\d", e["sms_von"]) and re.fullmatch(r"\d\d:\d\d", e["sms_bis"])
            and spanne >= timedelta(hours=3)):  # fmt: skip
        raise nein("Die Sendezeit muss mindestens drei Stunden lang sein")
    if not re.fullmatch(r"[A-Za-z0-9 ]{0,11}", e["sms_absender"]):
        raise nein("Absender: höchstens 11 Buchstaben und Ziffern, ohne Umlaute")
    felder = re.findall(r"\{(.*?)\}", e["sms_text"])
    if not {"datum", "uhrzeit"} <= set(felder) or set(felder) - set(PLATZHALTER):
        raise nein("Der SMS-Text braucht {datum} und {uhrzeit}. Möglich sind noch {ordination} und {telefon}")
    if not e["sms"]:
        return
    if "telefon" in felder and not e["telefon"].strip():
        raise nein("Für den SMS-Text fehlt die Telefonnummer der Ordination (Verwaltung › Ordination)")
    muster = text(e, k.uhr.jetzt())
    if fremd := sorted(set(muster) - _GSM):
        raise nein(f"Diese Zeichen gehen in einer SMS nicht: {' '.join(fremd)}")
    if len(muster) > 306:
        raise nein("Der SMS-Text ist zu lang, höchstens 306 Zeichen")
    if not simuliert and not zugang_da(k):
        raise Problem(409, "sms_zugang_fehlt", "Zuerst den Zugang zu websms eintragen")


# ── Zugang ───────────────────────────────────────────────────────────────
def zugang_da(k: Kern) -> bool:
    return k.conn.execute("SELECT 1 FROM ordi_zugang WHERE dienst = 'websms'").fetchone() is not None


def zugang_setzen(k: Kern, s: Sitzung, token: str) -> None:
    rolle(s, "admin")
    token = token.strip()
    if not re.fullmatch(r"[\x21-\x7e]{8,200}", token):
        raise Problem(422, "wert_ungueltig", "Das ist kein gültiger API-Token")
    with Transaktion(k.conn):
        k.conn.execute(
            "INSERT INTO ordi_zugang VALUES ('websms', ?, ?) ON CONFLICT(dienst) DO UPDATE SET"
            " wert_enc = excluded.wert_enc, geaendert_am = excluded.geaendert_am",
            (k.ver_stamm("ordi_zugang", "wert_enc", "websms", token), k.uhr.iso()),
        )
        # was am alten Zugang gescheitert ist, gleich noch einmal versuchen
        k.conn.execute("UPDATE ordi_sms SET naechster_versuch = NULL WHERE status = 'geplant'")
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "sms_zugang_geaendert", "praxis", "praxis",
                       geraet_id=s.geraet_id)  # fmt: skip


def _token(k: Kern) -> str:
    r = k.conn.execute("SELECT wert_enc FROM ordi_zugang WHERE dienst = 'websms'").fetchone()
    return (k.ent_stamm("ordi_zugang", "wert_enc", "websms", r["wert_enc"]) or "") if r else ""


# ── Dienst ───────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Ergebnis:
    status: str  # gesendet | spaeter (sicher nicht gesendet, wiederholen) | fehler (endgültig) | unklar
    fehler: str = ""  # Schlüssel in fehlercodes.csv
    code: int | None = None  # statusCode von websms oder HTTP-Status


Sender = Callable[[str, str, str, str, str], Ergebnis]  # token, nummer, text, absender, id

_ZUGANG = {
    4001,
    4003,
    4014,
    4021,
    4022,
    4035,
}  # Konto, Absender, gesperrte Adresse: Verwaltung muss etwas tun
_SPAETER = {4013, 4023, 4025, 5003}  # Limit erreicht oder Dienst überlastet


def simuliert(token: str, nummer: str, text: str, absender: str, id_: str) -> Ergebnis:
    """Testmodus: verschickt nichts."""
    return Ergebnis("gesendet", code=2000)


def websms(
    token: str, nummer: str, text: str, absender: str, id_: str, transport: httpx.BaseTransport | None = None
) -> Ergebnis:
    daten: dict[str, Any] = {
        "recipientAddressList": [nummer], "messageContent": text, "clientMessageId": id_,
    }  # fmt: skip
    if absender:
        daten |= {"senderAddress": absender, "senderAddressType": "alphanumeric"}
    try:
        with httpx.Client(timeout=15, transport=transport) as c:
            r = c.post(ADRESSE, json=daten, headers={"Authorization": f"Bearer {token}"})
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ProxyError):
        return Ergebnis("spaeter", "sms_nicht_erreichbar")
    except httpx.TransportError:
        return Ergebnis("unklar", "sms_unklar")  # die Anfrage war womöglich schon dort
    try:
        code = int(r.json()["statusCode"])
    except (ValueError, KeyError, TypeError):
        code = 0
    if code in (2000, 2001):
        return Ergebnis("gesendet", code=code)
    if code in _ZUGANG or (not code and r.status_code in (401, 403)):
        return Ergebnis("spaeter", "sms_zugang_abgelehnt", code or r.status_code)
    if code in _SPAETER or (not code and r.status_code in (429, 503)):
        return Ergebnis("spaeter", "sms_nicht_erreichbar", code or r.status_code)
    if 4000 <= code < 5000 or (not code and 300 <= r.status_code < 500):
        return Ergebnis("fehler", "sms_abgelehnt", code or r.status_code)
    return Ergebnis("unklar", "sms_unklar", code or r.status_code)


# ── Planen und senden ────────────────────────────────────────────────────
def _tagesbeginn(t: datetime) -> str:
    return iso(datetime.combine(t.astimezone(WIEN).date(), time(), tzinfo=WIEN))


def _termine(k: Kern, v: Verzeichnis, ab: datetime, bis: datetime | None = None) -> list[tuple[Any, str]]:
    """Termine mit Person ab diesem Tag und was gegen eine Erinnerung spricht (leer = nichts)."""
    personen = {r["patient_id"]: d for r, d in v.alle(k)}
    erg, gesehen = [], set()
    for t in k.conn.execute(
        "SELECT t.id, t.beginn, t.patient_id, COALESCE(o.stand, 'geplant') AS stand FROM termin t"
        " LEFT JOIN ordi_termin o ON o.termin_id = t.id WHERE t.storniert = 0 AND t.patient_id IS NOT NULL"
        " AND t.beginn >= ? AND t.beginn <= ? ORDER BY t.beginn, t.id",
        (_tagesbeginn(ab), iso(bis) if bis else "9999"),
    ):
        d = personen.get(t["patient_id"], {})
        tag = (t["patient_id"], aus_iso(t["beginn"]).astimezone(WIEN).date())
        grund = (
            "weiterer" if tag in gesehen  # mehrere Termine am selben Tag: nur der erste zählt
            else "ohne_einwilligung" if not d.get("sms_einwilligung")
            else "" if nummer(d) else "ohne_nummer"
        )  # fmt: skip
        gesehen.add(tag)
        erg.append((t, grund))
    return erg


def lagen(k: Kern, v: Verzeichnis, von: datetime, bis: datetime) -> dict[str, dict[str, Any]]:
    """Für Kalender und Akte: Termin-ID → Stand der Erinnerung. Ohne Eintrag gibt es nichts zu sagen."""
    e, jetzt, erg = einstellungen(k), k.uhr.jetzt(), {}
    zeilen = {
        (r["termin_id"], r["beginn"], r["patient_id"]): r
        for r in k.conn.execute(
            "SELECT * FROM ordi_sms WHERE termin_id IS NOT NULL AND beginn >= ? AND beginn <= ?", (_tagesbeginn(von), iso(bis))
        )
    }  # fmt: skip
    for t, grund in _termine(k, v, von, bis):
        r = zeilen.get((t["id"], t["beginn"], t["patient_id"]))
        beginn = aus_iso(t["beginn"])
        if r and r["status"] != "geplant":
            erg[t["id"]] = {"status": r["status"], "zeit": r["gesendet_am"]}
        elif e["sms"] and beginn > jetzt and t["stand"] == "geplant":
            wann = faellig(beginn, e)
            status = grund or ("geplant" if r or wann > jetzt else "zu_kurz")
            erg[t["id"]] = {"status": status, "zeit": iso(max(wann, jetzt)) if status == "geplant" else None}
    return erg


def planen(k: Kern, v: Verzeichnis, e: dict[str, Any]) -> None:
    """Gleicht die geplanten Erinnerungen mit dem Kalender ab. Neu dazu kommt nur, was noch nicht fällig ist:
    kurzfristig vereinbarte Termine bekommen keine SMS, ebenso alles Nahe beim ersten Einschalten."""
    jetzt = k.uhr.jetzt()
    soll = {
        (t["id"], t["beginn"], t["patient_id"]): iso(faellig(aus_iso(t["beginn"]), e))
        for t, grund in (_termine(k, v, jetzt) if e["sms"] else [])
        if not grund and t["stand"] == "geplant" and aus_iso(t["beginn"]) > jetzt
    }
    ist = {
        (r["termin_id"], r["beginn"], r["patient_id"]): r
        for r in k.conn.execute("SELECT * FROM ordi_sms WHERE termin_id IS NOT NULL")
    }
    weg = [(r["id"],) for s, r in ist.items() if r["status"] == "geplant" and s not in soll]
    anders = [(f, ist[s]["id"]) for s, f in soll.items()
              if s in ist and ist[s]["status"] == "geplant" and ist[s]["faellig_am"] != f]  # fmt: skip
    neu = [(ulid(k.uhr), *s, f, iso(jetzt)) for s, f in soll.items() if s not in ist and f > iso(jetzt)]
    if weg or anders or neu:
        with Transaktion(k.conn):
            k.conn.executemany("DELETE FROM ordi_sms WHERE id = ? AND status = 'geplant'", weg)
            k.conn.executemany("UPDATE ordi_sms SET faellig_am = ? WHERE id = ?", anders)
            k.conn.executemany(
                "INSERT INTO ordi_sms (id, termin_id, beginn, patient_id, faellig_am, erstellt_am) VALUES (?,?,?,?,?,?)",
                neu,
            )


def _melde(schluessel: str, code: int | None = None) -> None:
    log.warning(
        schluessel, extra={"fehler_code": str(code or "")}
    )  # landet über den Protokollfaenger in der Liste


def _abschliessen(k: Kern, r: Any, erg: Ergebnis) -> None:
    jetzt = k.uhr.jetzt()
    status, wieder = erg.status, None
    if status == "spaeter":
        status = "fehler" if r["termin_id"] is None else "geplant"
        wieder = iso(jetzt + timedelta(minutes=min(5 * 2 ** min(r["versuche"], 6), 60)))
    with Transaktion(k.conn):
        k.conn.execute(
            "UPDATE ordi_sms SET status = ?, versuche = versuche + 1, naechster_versuch = ?, fehler = ?,"
            " dienst_code = ?, gesendet_am = ?, nummer_enc = NULL WHERE id = ?",
            (status, wieder, erg.fehler or None, erg.code, iso(jetzt) if status == "gesendet" else None, r["id"]),
        )  # fmt: skip
        if r["termin_id"] and status != "geplant":
            audit.schreibe(
                k.conn, k.uhr, AKTEUR, "sms_erinnerung", "termin", r["termin_id"], {"status": status}
            )
    if erg.fehler and r["termin_id"]:
        _melde(erg.fehler, erg.code)


def _beanspruche(k: Kern, r: Any) -> bool:
    """Vermerkt den Versand, bevor etwas hinausgeht, und nur, wenn der Termin noch genauso besteht."""
    with Transaktion(k.conn):
        n = k.conn.execute(
            "UPDATE ordi_sms SET status = 'sendet' WHERE id = ? AND status = 'geplant' AND (termin_id IS NULL"
            " OR EXISTS (SELECT 1 FROM termin t WHERE t.id = termin_id AND t.storniert = 0"
            " AND t.beginn = ordi_sms.beginn AND t.patient_id = ordi_sms.patient_id))",
            (r["id"],),
        ).rowcount
    return bool(n == 1)


def _faellige(k: Kern) -> list[Any]:
    jetzt = k.uhr.iso()
    return k.conn.execute(
        "SELECT * FROM ordi_sms WHERE status = 'geplant' AND faellig_am <= ? AND COALESCE(naechster_versuch, '') <= ?"
        " ORDER BY termin_id IS NOT NULL, faellig_am",
        (jetzt, jetzt),
    ).fetchall()


def durchlauf(k: Kern, v: Verzeichnis, sender: Sender, neu_planen: bool = True) -> int:
    """Ein Durchgang des Dienstes. Liefert, wie viele SMS hinausgegangen sind."""
    e, jetzt = einstellungen(k), k.uhr.jetzt()
    # Es sendet nur dieser eine Thread. „sendet“ zu Beginn heißt: der Server ist mitten im Versand ausgegangen
    for r in k.conn.execute("SELECT * FROM ordi_sms WHERE status = 'sendet'").fetchall():
        _abschliessen(k, r, Ergebnis("unklar", "sms_unklar"))
    if e["sms"]:
        for r in k.conn.execute(
            "SELECT * FROM ordi_sms WHERE status = 'geplant' AND beginn < ? AND faellig_am <= ?",
            (iso(jetzt + SPAETESTENS), iso(jetzt)),
        ).fetchall():
            _abschliessen(k, r, Ergebnis("verpasst", "sms_verpasst"))
    if neu_planen or _faellige(k):
        planen(k, v, e)  # unmittelbar vor dem Senden: Absage oder Widerruf von eben zählt
    offen = [r for r in _faellige(k) if r["termin_id"] is None or (e["sms"] and sendezeit(jetzt, e))]
    if not offen:
        return 0
    token, personen, n = _token(k), {r["patient_id"]: d for r, d in v.alle(k)}, 0
    for r in offen:
        if r["termin_id"]:
            ziel, inhalt = nummer(personen[r["patient_id"]]), text(e, aus_iso(r["beginn"]))
        else:
            ziel = k.ent_stamm("ordi_sms", "nummer_enc", r["id"], r["nummer_enc"])
            inhalt = "Test: " + text(e, jetzt + timedelta(hours=e["sms_stunden"]))
        if not ziel or not _beanspruche(k, r):
            continue
        erg = sender(token, ziel, inhalt, e["sms_absender"].strip(), r["id"])
        _abschliessen(k, r, erg)
        n += erg.status == "gesendet"
        if erg.status == "spaeter":
            break  # Dienst oder Zugang geht gerade nicht, die übrigen kommen beim nächsten Mal
    return n


def loeschlauf(k: Kern) -> None:
    alt = k.uhr.iso(-timedelta(days=AUFHEBEN_TAGE))
    k.conn.execute("DELETE FROM ordi_sms WHERE COALESCE(beginn, erstellt_am) < ?", (alt,))


class Erinnerungen:
    """Läuft als Thread im Server, mit eigener Datenbankverbindung. Netzwerk nie in einer Anfrage der Oberfläche:
    dort hält jede Anfrage die Datenbanksperre."""

    def __init__(self, k: Kern, sender: Sender = websms, takt_s: float = 3.0) -> None:
        self.k, self.sender, self.takt_s, self.stopp = k, sender, takt_s, threading.Event()
        self.v = Verzeichnis()

    def laufe(self) -> None:
        planen_um = loeschen_um = 0.0
        while not self.stopp.wait(self.takt_s):
            try:
                jetzt = uhrwerk.monotonic()
                if jetzt >= loeschen_um:
                    loeschen_um = jetzt + 3600
                    loeschlauf(self.k)
                durchlauf(self.k, self.v, self.sender, neu_planen=jetzt >= planen_um)
                if jetzt >= planen_um:
                    planen_um = jetzt + 60
            except Exception:  # noqa: BLE001
                log.exception("sms_schleife")
                self.stopp.wait(60)

    def starte_thread(self) -> threading.Thread:
        t = threading.Thread(target=self.laufe, name="ordi-sms", daemon=True)
        t.start()
        return t


# ── Verwaltung ───────────────────────────────────────────────────────────
def uebersicht(k: Kern, s: Sitzung, simuliert: bool) -> dict[str, Any]:
    """Nur Anzahlen: Admin sieht keine Patientendaten. Der einzelne Termin zeigt seinen Stand im Kalender."""
    rolle(s, "admin")
    seit = k.uhr.iso(-timedelta(days=30))
    n = dict(k.conn.execute(
        "SELECT status, COUNT(*) FROM ordi_sms WHERE termin_id IS NOT NULL AND (status = 'geplant' OR beginn >= ?)"
        " GROUP BY status", (seit,)).fetchall())  # fmt: skip
    t = k.conn.execute("SELECT * FROM ordi_sms WHERE termin_id IS NULL ORDER BY erstellt_am DESC, id DESC LIMIT 1").fetchone()  # fmt: skip
    c = fehler.code(t["fehler"]) if t and t["fehler"] else None
    return {
        "zugang": zugang_da(k), "simuliert": simuliert, "geplant": n.get("geplant", 0),
        "gesendet": n.get("gesendet", 0), "nicht_gesendet": sum(n.get(x, 0) for x in ("fehler", "unklar", "verpasst")),
        "test": {"id": t["id"], "status": t["status"], "dienst_code": t["dienst_code"],
                 "meldung": f"{c.nummer} {c.titel}. {c.hilfe}" if c else ""} if t else None,
    }  # fmt: skip


def test_anlegen(k: Kern, s: Sitzung, roh: str, simuliert: bool) -> str:
    rolle(s, "admin")
    if not (n := nummer_aus(roh)):
        raise Problem(422, "sms_nummer_ungueltig", "Das ist keine gültige Mobilnummer")
    if not simuliert and not zugang_da(k):
        raise Problem(409, "sms_zugang_fehlt", "Zuerst den Zugang zu websms eintragen")
    sid = ulid(k.uhr)
    with Transaktion(k.conn):
        k.conn.execute("INSERT INTO ordi_sms (id, faellig_am, nummer_enc, erstellt_am) VALUES (?,?,?,?)",
                       (sid, k.uhr.iso(), k.ver_stamm("ordi_sms", "nummer_enc", sid, n), k.uhr.iso()))  # fmt: skip
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "sms_test", "praxis", "praxis", geraet_id=s.geraet_id)
    return sid
