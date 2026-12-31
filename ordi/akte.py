"""Paro-Messung und Dokumente."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from chairside import audit
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.krypto import STAMMDATEN
from chairside.zeit import ulid

from ordi.basis import datum, kuerzel, rolle, team
from ordi.kartei import FDI

MAX_DATEI = 50 * 1024 * 1024
KATEGORIEN = ("Röntgen", "Foto", "Befund", "Anamnese", "Einverständnis", "Brief", "Sonstiges")
# Nur diese Typen zeigt das Programm selbst an; alles andere wird nur heruntergeladen
ANZEIGBAR = ("image/png", "image/jpeg", "image/webp", "application/pdf")


# ── Paro ─────────────────────────────────────────────────────────────────
def paro_liste(k: Kern, s: Sitzung, pid: str) -> list[dict[str, Any]]:
    team(s)
    return [
        {"id": r["id"], "datum": r["datum"],
         "zaehne": json.loads(k.ent_stamm("ordi_paro", "inhalt_enc", r["id"], r["inhalt_enc"]) or "{}")}
        for r in k.conn.execute("SELECT * FROM ordi_paro WHERE patient_id = ? ORDER BY datum DESC", (pid,))
    ]  # fmt: skip


def paro_speichern(k: Kern, s: Sitzung, pid: str, zaehne: dict[str, Any]) -> None:
    """Messung von heute. `st` = Sondierungstiefe an 6 Stellen (mb, b, db, ml, l, dl), `blut` = 6 × ja/nein."""
    rolle(s, "arzt", "assistenz")
    sauber: dict[str, Any] = {}
    for zahn, w in zaehne.items():
        st, blut = w.get("st") or [None] * 6, w.get("blut") or [False] * 6
        if not FDI.match(zahn) or len(st) != 6 or len(blut) != 6:
            raise Problem(422, "paro_ungueltig", f"Messwerte für Zahn {zahn} sind unvollständig")
        if any(x is not None and (not isinstance(x, int) or not 0 <= x <= 15) for x in st):
            raise Problem(422, "paro_ungueltig", f"Zahn {zahn}: Sondierungstiefe muss 0 bis 15 mm sein")
        lock = int(w.get("lock") or 0)
        if not 0 <= lock <= 3:
            raise Problem(422, "paro_ungueltig", f"Zahn {zahn}: Lockerung muss 0 bis 3 sein")
        if any(x is not None for x in st) or any(blut) or lock:
            sauber[zahn] = {"st": st, "blut": [bool(x) for x in blut], "lock": lock}
    tag = datum(None, k)
    with Transaktion(k.conn):
        alt = k.conn.execute(
            "SELECT id FROM ordi_paro WHERE patient_id = ? AND datum = ?", (pid, tag)
        ).fetchone()
        mid = alt["id"] if alt else ulid(k.uhr)
        geheim = k.ver_stamm("ordi_paro", "inhalt_enc", mid, sauber)
        k.conn.execute(
            "INSERT INTO ordi_paro (id, patient_id, datum, inhalt_enc, erstellt_von, erstellt_am) VALUES (?,?,?,?,?,?)"
            " ON CONFLICT(patient_id, datum) DO UPDATE SET inhalt_enc = excluded.inhalt_enc",
            (mid, pid, tag, geheim, s.benutzer_id, k.uhr.iso()),
        )
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "paro_gemessen", "patient", pid, {"anzahl": len(sauber)},
                       geraet_id=s.geraet_id)  # fmt: skip


# ── Dokumente ────────────────────────────────────────────────────────────
def _pfad(k: Kern, did: str) -> Path:
    return k.daten / "dokumente" / f"{did}.hod"


def dokumente(k: Kern, s: Sitzung, pid: str) -> list[dict[str, Any]]:
    team(s)
    namen = kuerzel(k)
    return [
        {"id": r["id"], "datum": r["datum"], "kategorie": r["kategorie"], "typ": r["typ"], "groesse": r["groesse"],
         "name": k.ent_stamm("ordi_dokument", "name_enc", r["id"], r["name_enc"]),
         "von": namen.get(r["erstellt_von"], "")}
        for r in k.conn.execute(
            "SELECT * FROM ordi_dokument WHERE patient_id = ? AND geloescht_am IS NULL ORDER BY datum DESC, id DESC", (pid,))
    ]  # fmt: skip


def dokument_ablegen(k: Kern, s: Sitzung, pid: str, name: str, typ: str, kategorie: str, daten: bytes) -> str:
    team(s)
    if not k.conn.execute("SELECT 1 FROM patient WHERE id = ?", (pid,)).fetchone():
        raise nicht_gefunden("Patient:in")
    if kategorie not in KATEGORIEN:
        raise Problem(422, "kategorie_ungueltig", "Unbekannte Dokumentkategorie")
    if not daten or len(daten) > MAX_DATEI:
        raise Problem(413, "datei_groesse", "Die Datei ist leer oder größer als 50 MB")
    did = ulid(k.uhr)
    name = re.sub(r'[\x00-\x1f\\/:*?"<>|]', "_", name).strip()[-150:] or "Dokument"
    typ = typ if re.fullmatch(r"[\w.+-]+/[\w.+-]+", typ or "") else "application/octet-stream"
    pfad = _pfad(k, did)
    pfad.parent.mkdir(exist_ok=True)
    # Zuerst die Datei, dann die Zeile: Bricht es dazwischen ab, bleibt höchstens eine unlesbare Datei liegen
    pfad.write_bytes(k.tresor.ver(STAMMDATEN, "ordi_dokument", "datei", did, daten))
    with Transaktion(k.conn):
        k.conn.execute(
            "INSERT INTO ordi_dokument (id, patient_id, datum, name_enc, kategorie, typ, groesse, erstellt_von, erstellt_am)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (did, pid, datum(None, k), k.ver_stamm("ordi_dokument", "name_enc", did, name), kategorie, typ, len(daten),
             s.benutzer_id, k.uhr.iso()),
        )  # fmt: skip
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "dokument_abgelegt", "patient", pid, geraet_id=s.geraet_id
        )
    return did


def dokument_lesen(k: Kern, s: Sitzung, did: str) -> tuple[str, str, bytes]:
    team(s)
    r = k.conn.execute("SELECT * FROM ordi_dokument WHERE id = ? AND geloescht_am IS NULL", (did,)).fetchone()
    if r is None or not _pfad(k, did).exists():
        raise nicht_gefunden("Dokument")
    daten = k.tresor.ent(STAMMDATEN, "ordi_dokument", "datei", did, _pfad(k, did).read_bytes())
    with Transaktion(k.conn):
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "dokument_geoeffnet", "dokument", did, geraet_id=s.geraet_id
        )
    return k.ent_stamm("ordi_dokument", "name_enc", did, r["name_enc"]) or "Dokument", r["typ"], daten


def dokument_loeschen(k: Kern, s: Sitzung, did: str) -> None:
    """Nur ausblenden; die Datei bleibt wegen der Aufbewahrungspflicht verschlüsselt liegen."""
    rolle(s, "arzt")
    with Transaktion(k.conn):
        n = k.conn.execute("UPDATE ordi_dokument SET geloescht_am = ? WHERE id = ? AND geloescht_am IS NULL",
                           (k.uhr.iso(), did)).rowcount  # fmt: skip
        if n != 1:
            raise nicht_gefunden("Dokument")
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "dokument_ausgeblendet", "dokument", did, geraet_id=s.geraet_id
        )
