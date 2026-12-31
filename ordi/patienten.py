"""Patientenstamm und Suche. Jede Person steht in der Chairside-Tabelle `patient` (dort nur Name und
Geburtsjahr) und mit allen Stammdaten verschlüsselt in `ordi_patient`."""

from __future__ import annotations

import json
import re
from datetime import date
from typing import Any

from chairside import audit
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import ulid
from ordi.basis import heute, team

FELDER = (
    "nachname", "vorname", "titel", "anrede", "geburtsdatum", "svnr", "strasse", "plz", "ort", "land",
    "telefon", "mobil", "email", "versicherung", "versichert_bei", "zusatzversicherung", "beruf", "hausarzt",
    "zuweiser", "herkunft", "warnhinweis", "allergien", "medikamente", "erkrankungen", "notiz", "recall_am",
    "rechnung_an", "sms_einwilligung",
)  # fmt: skip
_GEWICHTE = (3, 7, 9, 0, 5, 8, 4, 2, 1, 6)


def svnr_gueltig(nr: str) -> bool:
    """Prüfziffer der österreichischen Sozialversicherungsnummer (4. Stelle, Modulo 11)."""
    z = re.sub(r"\s", "", nr)
    if not re.fullmatch(r"\d{10}", z):
        return False
    return sum(int(c) * g for c, g in zip(z, _GEWICHTE, strict=True)) % 11 == int(z[3])


def _saeubern(daten: dict[str, Any]) -> dict[str, str]:
    d = {f: str(daten.get(f) or "").strip()[:2000] for f in FELDER}
    if not d["nachname"]:
        raise Problem(422, "name_fehlt", "Der Nachname fehlt")
    for f, was in (("geburtsdatum", "Geburtsdatum"), ("recall_am", "Recall-Datum"),
                   ("sms_einwilligung", "Einwilligung zur SMS")):  # fmt: skip
        if d[f]:
            try:
                d[f] = date.fromisoformat(d[f]).isoformat()
            except ValueError as exc:
                raise Problem(422, "datum_ungueltig", f"{was} ist kein gültiges Datum") from exc
    d["svnr"] = re.sub(r"\s", "", d["svnr"])
    return d


def anzeigename(d: dict[str, str]) -> str:
    return " ".join(x for x in (d["nachname"], d["vorname"]) if x)


def _schreibe_namen(k: Kern, pid: str, d: dict[str, str]) -> None:
    """Chairside (iPad, Freigaben) zeigt denselben Namen."""
    jahr = d["geburtsdatum"][:4]
    k.conn.execute(
        "UPDATE patient SET anzeigename_enc = ?, geburtsjahr_enc = ? WHERE id = ?",
        (k.ver_stamm("patient", "anzeigename_enc", pid, anzeigename(d)),
         k.ver_stamm("patient", "geburtsjahr_enc", pid, jahr) if jahr else None, pid),
    )  # fmt: skip


def _naechste_nr(k: Kern) -> int:
    return int(k.conn.execute("SELECT COALESCE(MAX(nr), 0) + 1 FROM ordi_patient").fetchone()[0])


def _anlegen(k: Kern, akteur: str, geraet_id: str | None, d: dict[str, str], nr: int | None = None) -> str:
    """In einer Transaktion aufrufen."""
    pid = ulid(k.uhr)
    nr = nr or _naechste_nr(k)
    if k.conn.execute("SELECT 1 FROM ordi_patient WHERE nr = ?", (nr,)).fetchone():
        raise Problem(409, "nr_vergeben", f"Die Patientennummer {nr} gibt es schon")
    k.conn.execute(
        "INSERT INTO patient (id, externe_id, anzeigename_enc, erstellt_am) VALUES (?,?,?,?)",
        (pid, f"P{nr}", k.ver_stamm("patient", "anzeigename_enc", pid, anzeigename(d)), k.uhr.iso()),
    )
    _schreibe_namen(k, pid, d)
    k.conn.execute(
        "INSERT INTO ordi_patient (patient_id, nr, daten_enc, geaendert_am) VALUES (?,?,?,?)",
        (pid, nr, k.ver_stamm("ordi_patient", "daten_enc", pid, d), k.uhr.iso()),
    )
    audit.schreibe(k.conn, k.uhr, akteur, "patient_angelegt", "patient", pid, geraet_id=geraet_id)
    return pid


def uebernimm_fremde(k: Kern) -> None:
    """Personen, die über die Chairside-Apps angelegt wurden, bekommen auch hier Nummer und Stammblatt."""
    fremde = k.conn.execute(
        "SELECT p.* FROM patient p LEFT JOIN ordi_patient o ON o.patient_id = p.id WHERE o.patient_id IS NULL"
    ).fetchall()
    if not fremde:
        return
    with Transaktion(k.conn):
        for p in fremde:
            d = dict.fromkeys(FELDER, "")
            d["nachname"] = k.ent_stamm("patient", "anzeigename_enc", p["id"], p["anzeigename_enc"]) or "?"
            k.conn.execute(
                "INSERT OR IGNORE INTO ordi_patient (patient_id, nr, daten_enc, geaendert_am) VALUES (?,?,?,?)",
                (
                    p["id"],
                    _naechste_nr(k),
                    k.ver_stamm("ordi_patient", "daten_enc", p["id"], d),
                    k.uhr.iso(),
                ),
            )


def _daten(k: Kern, r: Any) -> dict[str, str]:
    d: dict[str, str] = json.loads(
        k.ent_stamm("ordi_patient", "daten_enc", r["patient_id"], r["daten_enc"]) or "{}"
    )
    return {**dict.fromkeys(FELDER, ""), **d}


class Verzeichnis:
    """Entschlüsselte Stammdaten im Arbeitsspeicher, damit die Suche beim Tippen schnell bleibt.
    Neu gelesen wird nur, was sich geändert hat (Spalte `stand`)."""

    def __init__(self) -> None:
        self._cache: dict[str, tuple[int, dict[str, str]]] = {}

    def alle(self, k: Kern) -> list[tuple[Any, dict[str, str]]]:
        erg = []
        staende = k.conn.execute("SELECT patient_id, nr, stand, archiviert FROM ordi_patient").fetchall()
        for r in staende:
            alt = self._cache.get(r["patient_id"])
            if alt is None or alt[0] != r["stand"]:
                zeile = k.conn.execute(
                    "SELECT * FROM ordi_patient WHERE patient_id = ?", (r["patient_id"],)
                ).fetchone()
                alt = (r["stand"], _daten(k, zeile))
                self._cache[r["patient_id"]] = alt
            erg.append((r, alt[1]))
        return erg


def _norm(s: str) -> str:
    s = s.casefold()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    return s


def hat_hinweis(d: dict[str, str]) -> bool:
    """Rotes „!“ in Suche und Kalender. Was es ist, steht in der Akte links oben."""
    return any(d[f] for f in ("warnhinweis", "allergien", "erkrankungen", "medikamente"))


def kurz(r: Any, d: dict[str, str]) -> dict[str, Any]:
    return {
        "id": r["patient_id"], "nr": r["nr"], "nachname": d["nachname"], "vorname": d["vorname"],
        "titel": d["titel"], "geburtsdatum": d["geburtsdatum"], "svnr": d["svnr"], "ort": d["ort"],
        "telefon": d["mobil"] or d["telefon"], "versicherung": d["versicherung"],
        "warnhinweis": hat_hinweis(d), "recall_am": d["recall_am"],
        "archiviert": bool(r["archiviert"]),
    }  # fmt: skip


def suchen(k: Kern, s: Sitzung, v: Verzeichnis, suche: str, archiv: bool = False) -> list[dict[str, Any]]:
    """Alle Wörter müssen vorkommen: Name, Nummer, Geburtsdatum (auch 01.10.1960), SVNR, Telefon, Ort."""
    team(s)
    uebernimm_fremde(k)
    worte = _norm(suche).split()
    treffer = []
    for r, d in v.alle(k):
        if r["archiviert"] and not archiv:
            continue
        geb = d["geburtsdatum"]
        geb_at = f"{geb[8:10]}.{geb[5:7]}.{geb[:4]}" if geb else ""
        tel = re.sub(r"\D", "", d["telefon"] + " " + d["mobil"])
        namen = _norm(f"{d['nachname']} {d['vorname']} {d['ort']}").split()

        def passt(
            w: str, namen: list[str] = namen, geb_at: str = geb_at, geb: str = geb, d: Any = d, tel: str = tel, r: Any = r
        ) -> bool:  # fmt: skip
            if any(n.startswith(w) for n in namen) or w == str(r["nr"]):
                return True
            ziffern = re.sub(r"\D", "", w)
            return bool(ziffern) and (
                geb_at.startswith(w)
                or geb.startswith(w)
                or d["svnr"].startswith(w)
                or (len(ziffern) >= 5 and ziffern in tel)
            )

        if all(passt(w) for w in worte):
            treffer.append(kurz(r, d))
    # Eine eingegebene Patientennummer steht ganz oben
    treffer.sort(
        key=lambda p: (str(p["nr"]) != suche.strip(), _norm(p["nachname"]), _norm(p["vorname"]), p["nr"])
    )
    return treffer[:200]


def lesen(k: Kern, s: Sitzung, pid: str) -> dict[str, Any]:
    team(s)
    uebernimm_fremde(k)
    r = k.conn.execute("SELECT * FROM ordi_patient WHERE patient_id = ?", (pid,)).fetchone()
    if r is None:
        raise nicht_gefunden("Patient:in")
    d = _daten(k, r)
    return {
        **d,
        "id": pid,
        "nr": r["nr"],
        "stand": r["stand"],
        "archiviert": bool(r["archiviert"]),
        "svnr_gueltig": svnr_gueltig(d["svnr"]) if d["svnr"] else None,
    }


def anlegen(k: Kern, s: Sitzung, daten: dict[str, Any]) -> dict[str, Any]:
    team(s)
    d = _saeubern(daten)
    with Transaktion(k.conn):
        pid = _anlegen(k, s.benutzer_id, s.geraet_id, d)
    return lesen(k, s, pid)


def aendern(k: Kern, s: Sitzung, pid: str, stand: int, daten: dict[str, Any]) -> dict[str, Any]:
    team(s)
    alt = lesen(k, s, pid)
    d = _saeubern({**{f: alt[f] for f in FELDER}, **daten})
    archiviert = int(bool(daten.get("archiviert", alt["archiviert"])))
    with Transaktion(k.conn):
        n = k.conn.execute(
            "UPDATE ordi_patient SET daten_enc = ?, archiviert = ?, stand = stand + 1, geaendert_am = ?"
            " WHERE patient_id = ? AND stand = ?",
            (k.ver_stamm("ordi_patient", "daten_enc", pid, d), archiviert, k.uhr.iso(), pid, stand),
        ).rowcount
        if n != 1:
            raise Problem(
                409, "version_veraltet", "Die Stammdaten wurden an einem anderen Platz geändert, bitte neu laden"
            )  # fmt: skip
        _schreibe_namen(k, pid, d)
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "stammdaten_geaendert", "patient", pid,
                       {"felder": sorted(f for f in FELDER if d[f] != alt[f])}, geraet_id=s.geraet_id)  # fmt: skip
    return lesen(k, s, pid)


def recall_liste(k: Kern, s: Sitzung, v: Verzeichnis) -> list[dict[str, Any]]:
    team(s)
    bis = heute(k).isoformat()
    liste = [
        kurz(r, d) for r, d in v.alle(k) if d["recall_am"] and d["recall_am"] <= bis and not r["archiviert"]
    ]
    return sorted(liste, key=lambda p: str(p["recall_am"]))
