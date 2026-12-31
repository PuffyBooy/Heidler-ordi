"""Umstieg von Softdent: Listen (Excel oder CSV) und Dokumente übernehmen.

- Art und Spalten werden an den Überschriften erkannt und lassen sich in der Oberfläche korrigieren.
- Die Probe ist die echte Übernahme, die am Ende zurückgerollt wird. Ihre Zahlen stimmen deshalb genau.
- Beliebig oft wiederholbar: Während des Parallelbetriebs bringt jede neue Liste nur die Unterschiede.
  Was hier inzwischen geändert wurde, bleibt unangetastet.
- Unklares wird nie geraten: Es steht im Bericht, oder die Karteizeile kommt vollständig als Text.
"""

from __future__ import annotations

import csv
import hashlib
import hmac
import io
import json
import os
import re
import zipfile
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import replace
from datetime import date, datetime, time, timedelta
from pathlib import PurePosixPath
from typing import Any

from chairside import audit
from chairside.auth import WIEN, Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem
from chairside.kern import Kern
from chairside.zeit import iso, ulid

from ordi import akte, kartei, patienten
from ordi.basis import heute, rolle
from ordi.patienten import _norm

MAX_DATEI = 200 * 1024 * 1024
KOPF_SUCHE = 25  # so viele Zeilen darf vor den Überschriften stehen (Titel, Datum des Ausdrucks)

_PERSON = {
    "nr": ("patnr", "patientennummer", "patientennr", "patientnr", "patid", "patientenid", "patientid"),
    "svnr": ("svnr", "svnummer", "sozialversicherungsnummer", "versicherungsnummer", "svn", "vsnr"),
    "nachname": ("nachname", "zuname", "familienname", "name", "patient", "patientenname", "patientin"),
    "vorname": ("vorname",),
    "geburtsdatum": ("geburtsdatum", "gebdatum", "geburtstag", "gebdat", "geb", "geboren"),
}
_BEHANDLER = ("behandler", "arzt", "ma", "mitarbeiter", "behandelnder", "zahnarzt")
SPALTEN: dict[str, dict[str, tuple[str, ...]]] = {
    "leistung": {
        "code": ("code", "kuerzel", "leistungscode", "leistungsnr", "leistungsnummer", "position", "pos", "nr"),
        "name": ("bezeichnung", "name", "leistung", "leistungstext", "text", "beschreibung"),
        "preis": ("preis", "honorar", "betrag", "tarif", "einzelpreis", "privatpreis", "privathonorar", "brutto"),
        "abrechnung": ("abrechnung", "verrechnung", "kp", "kasseprivat", "abrechnungsart"),
    },
    "patient": {
        **_PERSON,
        "nr": (*_PERSON["nr"], "nr", "nummer", "id"),
        "titel": ("titel",),
        "anrede": ("anrede", "geschlecht"),
        "strasse": ("strasse", "adresse", "anschrift"),
        "plz": ("plz", "postleitzahl"),
        "ort": ("ort", "wohnort", "stadt"),
        "land": ("land",),
        "telefon": ("telefon", "tel", "festnetz", "telefonprivat", "telefon1", "telefonnummer"),
        "mobil": ("mobil", "handy", "mobiltelefon", "telefonmobil", "telefon2", "mobilnummer"),
        "email": ("email", "mail", "emailadresse"),
        "versicherung": ("versicherung", "kasse", "krankenkasse", "versicherungstraeger"),
        "versichert_bei": ("versichertbei", "hauptversicherter", "mitversichertbei"),
        "zusatzversicherung": ("zusatzversicherung",),
        "beruf": ("beruf",),
        "zuweiser": ("zuweiser",),
        "hausarzt": ("hausarzt",),
        "warnhinweis": ("warnhinweis", "cave", "achtung", "risiko"),
        "allergien": ("allergien", "allergie"),
        "medikamente": ("medikamente", "medikation"),
        "erkrankungen": ("erkrankungen", "krankheiten", "vorerkrankungen"),
        "notiz": ("notiz", "bemerkung", "anmerkung", "info", "bemerkungen"),
        "recall_am": ("recall", "recallam", "recalldatum", "naechsterrecall"),
    },
    "kartei": {
        **_PERSON,
        "datum": ("datum", "behandlungsdatum", "leistungsdatum", "tag"),
        "zahn": ("zahn", "zaehne", "zahnnr"),
        "flaechen": ("flaeche", "flaechen", "fl"),
        "code": ("code", "kuerzel", "leistungscode", "leistungsnr", "position", "pos"),
        "text": ("behandlung", "leistung", "leistungstext", "bezeichnung", "text", "eintrag", "beschreibung"),
        "begruendung": ("begruendung", "bemerkung", "anmerkung", "notiz"),
        "betrag": ("honorar", "betrag", "preis", "gesamt", "summe"),
        "abrechnung": ("abrechnung", "verrechnung", "kp", "kasseprivat", "abrechnungsart"),
        "behandler": _BEHANDLER,
    },
    "termin": {
        **_PERSON,
        "datum": ("datum", "termindatum", "tag", "termin"),
        "von": ("von", "beginn", "uhrzeit", "zeit", "start", "terminbeginn", "startzeit"),
        "bis": ("bis", "ende", "terminende", "endzeit"),
        "dauer": ("dauer", "dauermin", "minuten", "dauerinminuten"),
        "raum": ("raum", "ordination", "zimmer", "stuhl", "spalte", "ressource", "behandlungsraum"),
        "behandler": _BEHANDLER,
        "art": ("terminart", "art", "behandlungsart", "typ"),
        "notiz": ("notiz", "bemerkung", "anmerkung", "grund", "info", "text", "betreff", "behandlung"),
    },
}  # fmt: skip
ARTEN = tuple(SPALTEN)  # zugleich die Reihenfolge der Übernahme
_NUR_ZUM_FINDEN = ("nachname", "vorname", "geburtsdatum", "svnr")


# ── Lesen ────────────────────────────────────────────────────────────────
def _zelle(x: Any) -> str:
    if x is None:
        return ""
    if isinstance(x, datetime):
        return x.strftime("%Y-%m-%d") if x.time() == time() else x.strftime("%Y-%m-%d %H:%M")
    if isinstance(x, date):
        return x.isoformat()
    if isinstance(x, time):
        return x.strftime("%H:%M")
    if isinstance(x, float):
        return str(int(x)) if x.is_integer() else str(round(x, 4))
    return str(x).strip()


def _spaltenname(x: str) -> str:
    return re.sub(r"[^a-z0-9]", "", _norm(x))


_BEKANNT = {n for felder in SPALTEN.values() for namen in felder.values() for n in namen}


def _treffer(zeile: list[str]) -> int:
    return len({_spaltenname(x) for x in zeile} & _BEKANNT)


def tabelle(name: str, roh: bytes) -> tuple[int, list[list[str]]]:
    """Liefert (Zeilennummer der Überschriften, Zeilen ab den Überschriften)."""
    if len(roh) > MAX_DATEI:
        raise Problem(413, "datei_groesse", f"{name} ist größer als 200 MB")
    varianten: list[list[list[str]]]
    if roh[:4] == b"PK\x03\x04":
        from openpyxl.reader.excel import load_workbook

        try:
            mappe = load_workbook(io.BytesIO(roh), read_only=True, data_only=True)  # type: ignore[no-untyped-call]
            varianten = [
                [[_zelle(x) for x in z] for z in b.iter_rows(values_only=True)] for b in mappe.worksheets
            ]
        except (zipfile.BadZipFile, KeyError, ValueError) as exc:
            raise Problem(422, "datei_unlesbar", f"{name} ist keine lesbare Excel-Datei") from exc
    elif roh[:4] == b"\xd0\xcf\x11\xe0":
        raise Problem(422, "xls_alt", f"{name}: Bitte in Excel als .xlsx oder CSV speichern")
    else:
        for kodierung in ("utf-16" if roh[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig", "cp1252"):
            try:
                text = roh.decode(kodierung)
                break
            except UnicodeDecodeError:
                continue
        else:
            text = roh.decode("cp1252", errors="replace")
        if "\0" in text:
            raise Problem(422, "datei_unlesbar", f"{name} ist weder Excel noch CSV")
        varianten = []
        csv.field_size_limit(10_000_000)
        trenner = [t for t in ";\t,|" if t in text[:20_000]] or [";"]
        for t in trenner:
            # Nur mit dem passenden Trenner ganz lesen
            probe = list(csv.reader(io.StringIO(text[:20_000]), delimiter=t))[:KOPF_SUCHE]
            varianten.append(probe)
        beste = max(range(len(trenner)), key=lambda i: max((_treffer(z) for z in varianten[i]), default=0))
        varianten = [
            [[x.strip() for x in z] for z in csv.reader(io.StringIO(text), delimiter=trenner[beste])]
        ]
    bestes: tuple[int, int, list[list[str]]] = (-1, 0, [])
    for zeilen in varianten:
        for i, z in enumerate(zeilen[:KOPF_SUCHE]):
            if sum(1 for x in z if x) >= 2 and _treffer(z) > bestes[0]:
                bestes = (_treffer(z), i, zeilen)
    if not bestes[2]:
        raise Problem(422, "datei_leer", f"{name} enthält keine Tabelle")
    return bestes[1] + 1, bestes[2][bestes[1] :]


def _zuordnen(art: str, kopf: list[str]) -> dict[str, int]:
    namen = [_spaltenname(x) for x in kopf]
    erg: dict[str, int] = {}
    for feld, moeglich in SPALTEN[art].items():
        for n in moeglich:
            if n in namen and namen.index(n) not in erg.values():
                erg[feld] = namen.index(n)
                break
    return erg


def _fehlt(art: str, z: dict[str, int]) -> str:
    """Was für diese Art mindestens da sein muss; leer = alles da."""
    person = "nr" in z or "svnr" in z or {"nachname", "vorname", "geburtsdatum"} <= z.keys()
    if art == "patient":
        return "" if "nachname" in z else "Nachname"
    if art == "leistung":
        return "" if "code" in z and ("preis" in z or "name" in z) else "Kürzel und Bezeichnung oder Preis"
    if not person:
        return "Patientennummer"
    if art == "termin":
        return "" if "von" in z else "Beginn"
    return "" if "datum" in z and ("code" in z or "text" in z) else "Datum und Kürzel oder Behandlung"


def erkenne(kopf: list[str]) -> str | None:
    for art in ("termin", "kartei", "patient", "leistung"):
        z = _zuordnen(art, kopf)
        # „Name“ allein kann auch der Name einer Leistung sein
        if not _fehlt(art, z) and (
            art != "patient" or len(z.keys() & {"vorname", "geburtsdatum", "svnr"}) > 0
        ):
            return art
    return None


def lies_wahl(text: str) -> dict[str, Any]:
    try:
        w = json.loads(text)
        for x in w.values():
            if x.get("art") not in (*ARTEN, None, "") or not all(
                isinstance(i, int) and i >= 0 for i in (x.get("zuordnung") or {}).values()
            ):
                raise ValueError
    except (ValueError, AttributeError) as exc:
        raise Problem(422, "wahl_ungueltig", "Die Zuordnung der Spalten ist ungültig") from exc
    return dict(w)


# ── Werte ────────────────────────────────────────────────────────────────
def lies_datum(s: str, zweistellig: int | None = None) -> str:
    """TT.MM.JJJJ oder JJJJ-MM-TT, Uhrzeit dahinter wird ignoriert. Zweistellige Jahre nur, wenn das heutige
    Jahr mitgegeben wird; beim Geburtsdatum wären sie mehrdeutig."""
    s = re.split(r"[ T]", s.strip())[0]
    if not s:
        return ""
    if m := re.fullmatch(r"(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})", s):
        jahr = int(m[3])
        if jahr < 100:
            if zweistellig is None:
                raise ValueError("Jahr zweistellig")
            jahr += 2000 if jahr <= zweistellig % 100 + 5 else 1900
        return date(jahr, int(m[2]), int(m[1])).isoformat()
    return date.fromisoformat(s).isoformat()


def lies_zeit(s: str) -> time | None:
    m = re.search(r"(?:^|[ T])(\d{1,2})[:.](\d{2})(?::\d{2}(?:\.\d+)?)?(?: Uhr)?$", s.strip())
    return time(int(m[1]), int(m[2])) if m else None


def lies_cent(s: str) -> int | None:
    t = re.sub(r"[€\s]|EUR", "", s)
    if not t:
        return None
    if re.fullmatch(r"-?\d{1,3}(\.\d{3})+(,\d{1,2})?", t):
        t = t.replace(".", "")
    elif re.fullmatch(r"-?\d{1,3}(,\d{3})+\.\d{1,2}", t):
        t = t.replace(",", "")
    t = t.replace(",", ".")
    if not re.fullmatch(r"-?\d+(\.\d{1,4})?", t):
        raise ValueError("Betrag")
    return round(float(t) * 100)


def _abrechnung(s: str, sonst: str) -> str:
    n = _norm(s)
    return "P" if n.startswith("p") else "K" if n.startswith("k") else sonst


# ── Übernahme ────────────────────────────────────────────────────────────
class _Abbruch(Exception):
    """Rollt die Probe zurück."""


class _Bericht:
    def __init__(self) -> None:
        self.z: Counter[str] = Counter()
        self.fehler: list[str] = []
        self.hinweise: list[str] = []
        self.unbekannt: dict[str, Counter[str]] = {
            "behandler": Counter(),
            "code": Counter(),
            "raum": Counter(),
        }


class _Lauf:
    """Eine Übernahme innerhalb einer Transaktion."""

    def __init__(self, k: Kern, s: Sitzung) -> None:
        self.k, self.s = k, s
        self.jahr = heute(k).year
        self.salz = _salz(k)
        self.alt = {r["schluessel"]: dict(r) for r in k.conn.execute("SELECT * FROM ordi_import")}
        self.gesehen: set[str] = set()
        self.personen: dict[str, dict[str, str]] = {}
        self.nummern: dict[int, str] = {}
        for r in k.conn.execute("SELECT * FROM ordi_patient"):
            self.personen[r["patient_id"]] = patienten._daten(k, r)
            self.nummern[r["nr"]] = r["patient_id"]
        self.uebernommen = {r["ziel_id"] for r in self.alt.values() if r["art"] == "patient"}
        self._verzeichnisse()
        self.katalog = {r["code"]: dict(r) for r in k.conn.execute("SELECT * FROM ordi_leistung")}
        self.behandler = {}
        for r in k.conn.execute("SELECT id, kuerzel, anzeigename FROM benutzer"):
            self.behandler[_norm(r["kuerzel"])] = self.behandler[_norm(r["anzeigename"])] = r["id"]

    def _verzeichnisse(self) -> None:
        self.nach_svnr: dict[str, set[str]] = {}
        self.nach_name: dict[tuple[str, str, str], set[str]] = {}
        for pid, d in self.personen.items():
            self._merke_person(pid, d)

    def _merke_person(self, pid: str, d: dict[str, str]) -> None:
        self.personen[pid] = d
        if d["svnr"]:
            self.nach_svnr.setdefault(d["svnr"], set()).add(pid)
        self.nach_name.setdefault(_wer(d), set()).add(pid)

    def schluessel(self, *teile: str) -> str:
        return _hmac(self.salz, *teile)

    def merke(self, schluessel: str, art: str, ziel: str, pruef: str = "", stand: str = "") -> None:
        zeile = (schluessel, art, ziel, pruef, stand, self.k.uhr.iso())
        self.k.conn.execute("INSERT OR REPLACE INTO ordi_import VALUES (?,?,?,?,?,?)", zeile)
        self.alt[schluessel] = dict(
            zip(("schluessel", "art", "ziel_id", "pruef", "stand", "am"), zeile, strict=True)
        )
        self.gesehen.add(schluessel)

    def vergiss(self, schluessel: str) -> None:
        self.k.conn.execute("DELETE FROM ordi_import WHERE schluessel = ?", (schluessel,))
        del self.alt[schluessel]

    # ── Leistungen ───────────────────────────────────────────────────────
    def leistung(self, w: dict[str, str], b: _Bericht) -> None:
        code = w["code"]
        if not re.fullmatch(r"[^\s,;/]{1,8}", code):
            raise ValueError(f"Kürzel „{code[:20]}“ ist länger als 8 Zeichen oder enthält Leerzeichen")
        alt = self.katalog.get(code)
        preis = lies_cent(w["preis"])
        if preis is not None and preis < 0:
            raise ValueError("Der Preis ist negativ")
        neu = {
            "name": (w["name"] or (alt or {}).get("name") or code)[:120],
            "preis_cent": preis if preis is not None else (alt or {}).get("preis_cent", 0),
            "abrechnung": _abrechnung(w["abrechnung"], (alt or {}).get("abrechnung", "P")),
        }
        key, pruef = self.schluessel("leistung", code), self.schluessel(json.dumps(neu, sort_keys=True))
        if (self.alt.get(key) or {}).get("pruef") == pruef or (
            alt and all(alt[f] == x for f, x in neu.items())
        ):
            b.z["gleich"] += 1
        else:
            self.k.conn.execute(
                "INSERT INTO ordi_leistung (code, name, preis_cent, abrechnung, sort)"
                " VALUES (?1,?2,?3,?4,(SELECT COALESCE(MAX(sort),0)+1 FROM ordi_leistung))"
                " ON CONFLICT(code) DO UPDATE SET name = ?2, preis_cent = ?3, abrechnung = ?4",
                (code, neu["name"], neu["preis_cent"], neu["abrechnung"]),
            )
            b.z["geaendert" if alt else "neu"] += 1
            r = self.k.conn.execute("SELECT * FROM ordi_leistung WHERE code = ?", (code,)).fetchone()
            self.katalog[code] = dict(r)
        self.merke(key, "leistung", code, pruef)

    # ── Patient:innen ────────────────────────────────────────────────────
    def patient(self, w: dict[str, str], b: _Bericht) -> None:
        zusatz = []
        if "vorname" not in w and "," in w["nachname"]:
            w["nachname"], w["vorname"] = (x.strip() for x in w["nachname"].split(",", 1))
        for feld, was in (("geburtsdatum", "Geburtsdatum"), ("recall_am", "Recall")):
            if w.get(feld):
                try:
                    w[feld] = lies_datum(w[feld])
                except ValueError:
                    # Die Person nicht verlieren, nur das Datum in die Notiz stellen
                    zusatz.append(f"{was} laut Softdent: {w[feld]}")
                    w[feld] = ""
                    b.z["datum_notiz"] += 1
        nr = _nummer(w.pop("nr", ""))
        daten = {f: x for f, x in w.items() if f in patienten.FELDER}
        if zusatz:
            daten["notiz"] = "\n".join(x for x in (daten.get("notiz", ""), *zusatz) if x)
        d = patienten._saeubern(daten)
        key = self.schluessel("patient", str(nr)) if nr else self.schluessel("person", *_wer(d))
        pruef = self.schluessel(json.dumps(daten, sort_keys=True, ensure_ascii=False))
        if key in self.gesehen:
            raise ValueError(f"Patientennummer {nr} steht mehrmals in der Liste" if nr else "Person steht mehrmals in der Liste")  # fmt: skip
        alt = self.alt.get(key)
        if alt:
            r = self.k.conn.execute(
                "SELECT * FROM ordi_patient WHERE patient_id = ?", (alt["ziel_id"],)
            ).fetchone()
            pid, stand = r["patient_id"], alt["stand"]
            if alt["pruef"] == pruef:
                b.z["gleich"] += 1
            elif str(r["stand"]) != stand:
                b.z["behalten"] += 1
            else:
                d = patienten._saeubern({**self.personen[pid], **daten})
                self.k.conn.execute(
                    "UPDATE ordi_patient SET daten_enc = ?, stand = stand + 1, geaendert_am = ? WHERE patient_id = ?",
                    (self.k.ver_stamm("ordi_patient", "daten_enc", pid, d), self.k.uhr.iso(), pid),
                )
                patienten._schreibe_namen(self.k, pid, d)
                audit.schreibe(self.k.conn, self.k.uhr, self.s.benutzer_id, "stammdaten_geaendert", "patient", pid,
                               {"quelle": "softdent"}, geraet_id=self.s.geraet_id)  # fmt: skip
                self._merke_person(pid, d)
                stand = str(r["stand"] + 1)
                b.z["geaendert"] += 1
            self.merke(key, "patient", pid, pruef, stand)
            return
        # Schon von Hand angelegt? Dann verknüpfen statt doppelt anlegen
        gleiche = self.nach_name.get(_wer(d), set()) - self.uebernommen if d["geburtsdatum"] else set()
        if len(gleiche) == 1:
            pid = next(iter(gleiche))
            self.merke(key, "patient", pid, pruef, "hier angelegt")
            self.uebernommen.add(pid)
            b.z["behalten"] += 1
            return
        if nr and nr in self.nummern:
            d["notiz"] = "\n".join(x for x in (d["notiz"], f"Nummer in Softdent: {nr}") if x)
            b.hinweise.append(f"Nummer {nr} ist hier schon an eine andere Person vergeben. Die Person aus Softdent bekommt eine neue, die alte steht in der Notiz.")  # fmt: skip
        frei = nr if nr and nr not in self.nummern else max([*self.nummern, self.hoechste], default=0) + 1
        pid = patienten._anlegen(self.k, self.s.benutzer_id, self.s.geraet_id, d, frei)
        self.nummern[frei] = pid
        self.uebernommen.add(pid)
        self._merke_person(pid, d)
        self.merke(key, "patient", pid, pruef, "1")
        b.z["neu"] += 1

    hoechste = 0  # höchste Nummer in der Liste, damit neu vergebene dahinter liegen

    def finde(self, w: dict[str, str]) -> str | None:
        """Person zu einer Kartei- oder Terminzeile. Eine Nummer zählt nur, wenn sie aus Softdent übernommen
        wurde: Dieselbe Nummer kann hier eine andere Person haben."""
        pid = None
        if nr := _nummer(w.get("nr", "")):
            pid = (self.alt.get(self.schluessel("patient", str(nr))) or {}).get("ziel_id")
            if pid is None:
                raise ValueError(f"Patientennummer {nr} wurde noch nicht übernommen")
        elif w.get("svnr"):
            treffer = self.nach_svnr.get(re.sub(r"\s", "", w["svnr"]), set())
            pid = next(iter(treffer)) if len(treffer) == 1 else None
        elif w.get("nachname") and w.get("vorname") and w.get("geburtsdatum"):
            treffer = self.nach_name.get(_wer({**w, "geburtsdatum": lies_datum(w["geburtsdatum"])}), set())
            pid = next(iter(treffer)) if len(treffer) == 1 else None
        elif not w.get("nachname"):
            return None
        if pid is None:
            raise ValueError("Die Person ist nicht eindeutig zu finden")
        if w.get("nachname") and _norm(self.personen[pid]["nachname"]) not in _norm(w["nachname"]):
            raise ValueError("Nummer und Name gehören nicht zur selben Person")
        return str(pid)

    def _wer_behandelt(self, w: dict[str, str], b: _Bericht) -> tuple[str | None, str]:
        name = w.get("behandler", "")
        bid = self.behandler.get(_norm(name)) if name else None
        if name and not bid:
            b.unbekannt["behandler"][name] += 1
        return bid, "" if bid or not name else f"Behandler:in laut Softdent: {name}"

    # ── Kartei ───────────────────────────────────────────────────────────
    def kartei(self, zeilen: Iterable[tuple[int, dict[str, str]]], b: _Bericht) -> None:
        mehrfach: Counter[tuple[str, ...]] = Counter()
        tage: set[tuple[str, str]] = set()

        def eine(w: dict[str, str]) -> None:
            pid = self.finde(w)
            if pid is None:
                raise ValueError("Patientennummer fehlt")
            tag = lies_datum(w["datum"], self.jahr)
            if not tag:
                raise ValueError("Datum fehlt")
            inhalt = tuple(w.get(f, "") for f in ("zahn", "flaechen", "code", "text", "begruendung", "betrag", "abrechnung", "behandler"))  # fmt: skip
            if not any(inhalt[:5]):
                return
            tage.add((pid, tag))
            mehrfach[(pid, tag, *inhalt)] += 1
            key = self.schluessel("kartei", pid, tag, *inhalt, str(mehrfach[(pid, tag, *inhalt)]))
            alt = self.alt.get(key)
            if alt and alt["stand"] == "leistung":
                self.gesehen.add(key)
                b.z["gleich"] += 1
                return
            art, neu, abr, betrag, bid = self._karteizeile(w, b)
            if alt:
                # Kam zuletzt als Text, weil das Kürzel fehlte. Gibt es das Kürzel jetzt, wird daraus eine Leistung
                offen = self.k.conn.execute(
                    "SELECT 1 FROM ordi_kartei WHERE id = ? AND ersetzt_durch IS NULL AND storniert_am IS NULL",
                    (alt["ziel_id"],),
                ).fetchone()
                if art == "text" or not offen:
                    self.gesehen.add(key)
                    b.z["gleich"] += 1
                    return
            kid = kartei.schreibe_zeile(self.k, pid, self.s.benutzer_id, art, neu, datum_=tag, abrechnung=abr,
                                        betrag_cent=betrag, behandler_id=bid, quelle="import")  # fmt: skip
            if alt:
                self.k.conn.execute(
                    "UPDATE ordi_kartei SET ersetzt_durch = ? WHERE id = ?", (kid, alt["ziel_id"])
                )
            self.merke(key, "kartei", kid, stand=art)
            b.z["geaendert" if alt else "neu"] += 1
            if art == "text" and w.get("code"):
                b.z["als_text"] += 1

        self._jede(zeilen, b, eine)
        # In Softdent geändert oder gelöscht: Steht der Tag in der Liste, aber die Zeile nicht mehr, dann wird sie
        # hier storniert (bleibt in der Historie). Tage, die nicht in der Liste stehen, bleiben unberührt.
        # Zeilen mit Fehlern könnten so einen Tag unvollständig machen, dann lieber nichts stornieren.
        if b.fehler:
            return
        for r in self.k.conn.execute(
            "SELECT i.schluessel, k.id, k.patient_id, k.datum FROM ordi_import i JOIN ordi_kartei k ON k.id = i.ziel_id"
            " WHERE i.art = 'kartei' AND k.storniert_am IS NULL AND k.ersetzt_durch IS NULL"
        ).fetchall():
            if r["schluessel"] not in self.gesehen and (r["patient_id"], r["datum"]) in tage:
                self.k.conn.execute(
                    "UPDATE ordi_kartei SET storniert_am = ?, storniert_von = ? WHERE id = ?",
                    (self.k.uhr.iso(), self.s.benutzer_id, r["id"]),
                )
                self.vergiss(r["schluessel"])
                b.z["entfallen"] += 1

    def _karteizeile(self, w: dict[str, str], b: _Bericht) -> tuple[str, dict[str, Any], str | None, int, str | None]:  # fmt: skip
        bid, wer = self._wer_behandelt(w, b)
        begruendung = " · ".join(x for x in (w.get("begruendung", ""), wer) if x)
        code, zahn = w.get("code", ""), w.get("zahn", "")
        fl = re.sub(r"[\s,/-]", "", w.get("flaechen", ""))
        try:
            betrag = lies_cent(w.get("betrag", "")) or 0
        except ValueError:
            betrag = -1
        if code and code in self.katalog and betrag >= 0:
            try:
                roh = {"zahn": zahn, "flaechen": fl, "code": code, "text": w.get("text", ""), "begruendung": begruendung}  # fmt: skip
                neu = kartei.pruefe_inhalt(self.k, "leistung", roh)
                return "leistung", neu, _abrechnung(w.get("abrechnung", ""), self.katalog[code]["abrechnung"]), betrag, bid  # fmt: skip
            except Problem:
                pass
        elif code and code not in self.katalog:
            b.unbekannt["code"][code] += 1
        # Passt nicht ins Schema: alles, was in Softdent stand, als lesbarer Text
        guter_zahn = zahn if kartei.FDI.match(zahn) else ""
        teile = [
            "" if guter_zahn or not zahn else f"Zahn {zahn}",
            f"Fläche {fl}" if fl else "",
            code,
            w.get("text", ""),
            f"Honorar {w['betrag']}" if w.get("betrag") and betrag else "",
        ]
        text = " · ".join(x for x in teile if x) or begruendung or f"Zahn {zahn}"
        return "text", {"zahn": guter_zahn, "flaechen": "", "code": "", "text": text[:8000], "begruendung": begruendung[:1000]}, None, 0, bid  # fmt: skip

    # ── Termine ──────────────────────────────────────────────────────────
    def termine(self, zeilen: Iterable[tuple[int, dict[str, str]]], b: _Bericht) -> None:
        k = self.k
        raeume = {_norm(r["name"]): r["id"] for r in k.conn.execute("SELECT * FROM raum ORDER BY name")}
        arten = [dict(r) for r in k.conn.execute("SELECT * FROM ordi_terminart ORDER BY sort")]
        jetzt = k.uhr.iso()
        belegt: set[str] = set()
        mehrfach: Counter[tuple[str, ...]] = Counter()
        grenzen: dict[str, list[str]] = {}

        def raum(name: str) -> str:
            if not name and raeume:
                b.z["ohne_raum"] += 1
                return str(next(iter(raeume.values())))
            name = (name or "Raum 1")[:40]
            if _norm(name) not in raeume:
                rid = ulid(k.uhr)
                k.conn.execute("INSERT INTO raum (id, name) VALUES (?, ?)", (rid, name))
                audit.schreibe(k.conn, k.uhr, self.s.benutzer_id, "raum_angelegt", "raum", rid, geraet_id=self.s.geraet_id)  # fmt: skip
                raeume[_norm(name)] = rid
                b.unbekannt["raum"][name] += 1
            return str(raeume[_norm(name)])

        def einer(w: dict[str, str]) -> None:
            pid = self.finde(w)
            tag = lies_datum(w.get("datum", "") or w["von"], self.jahr)
            von = lies_zeit(w["von"])
            if von is None:
                raise ValueError("Beginn ist keine Uhrzeit")
            beginn = datetime.combine(date.fromisoformat(tag), von, tzinfo=WIEN)
            text = _norm(f"{w.get('art', '')} {w.get('notiz', '')}")
            ta = next((a for a in arten if _norm(a["name"]) in text or a["id"] in text), None)
            if bis := lies_zeit(w.get("bis", "")):
                ende = datetime.combine(beginn.date(), bis, tzinfo=WIEN)
            elif m := re.match(r"\d+", w.get("dauer", "")):
                ende = beginn + timedelta(minutes=int(m[0]))
            else:
                ende = beginn + timedelta(minutes=ta["dauer_min"] if ta else 30)
                b.z["ohne_ende"] += 1
            if ende <= beginn:
                raise ValueError("Das Ende liegt nicht nach dem Beginn")
            rid = raum(w.get("raum", ""))
            g = grenzen.setdefault(rid, [iso(beginn), iso(beginn)])
            g[:] = [min(g[0], iso(beginn)), max(g[1], iso(beginn))]
            wert = (pid or "", iso(beginn), iso(ende), rid, w.get("behandler", ""), w.get("art", ""), w.get("notiz", ""))  # fmt: skip
            mehrfach[wert] += 1
            key = self.schluessel("termin", *wert, str(mehrfach[wert]))
            belegt.add(key)
            if key in self.alt:
                b.z["gleich"] += 1
                return
            bid, wer = self._wer_behandelt(w, b)
            tid = ulid(k.uhr)
            titel = (w.get("art") or (ta["name"] if ta else "") or ("" if pid else w.get("notiz") or "Gesperrt"))[:200]  # fmt: skip
            notiz = " · ".join(x for x in (w.get("notiz", ""), wer) if x)[:2000]
            k.conn.execute(
                "INSERT INTO termin (id, externe_id, quelle, patient_id, raum_id, behandler_id, beginn, ende, titel_enc,"
                " synchronisiert_am) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (tid, tid, "ordi", pid, rid, bid, iso(beginn), iso(ende),
                 k.ver_stamm("termin", "titel_enc", tid, titel) if titel else None, jetzt),
            )  # fmt: skip
            k.conn.execute(
                "INSERT INTO ordi_termin (termin_id, art_id, notiz_enc) VALUES (?,?,?)",
                (tid, ta["id"] if ta else None if pid else "sperre",
                 k.ver_stamm("ordi_termin", "notiz_enc", tid, notiz) if notiz else None),
            )  # fmt: skip
            self.merke(key, "termin", tid, stand=jetzt)
            b.z["neu"] += 1

        self._jede(zeilen, b, einer)
        if not b.fehler:
            # Verschoben oder abgesagt: künftige Termine im Zeitraum der Liste, die dort nicht mehr stehen
            for r in k.conn.execute(
                "SELECT i.schluessel, t.id, t.raum_id, t.beginn FROM ordi_import i JOIN termin t ON t.id = i.ziel_id"
                " LEFT JOIN ordi_termin o ON o.termin_id = t.id WHERE i.art = 'termin' AND t.storniert = 0"
                " AND t.beginn > ? AND t.synchronisiert_am = i.stand AND COALESCE(o.stand, 'geplant') = 'geplant'"
                " AND NOT EXISTS (SELECT 1 FROM behandlung b WHERE b.termin_id = t.id)",
                (jetzt,),
            ).fetchall():
                g = grenzen.get(r["raum_id"])
                if r["schluessel"] not in belegt and g and g[0] <= r["beginn"] <= g[1]:
                    k.conn.execute("UPDATE termin SET storniert = 1 WHERE id = ?", (r["id"],))
                    self.vergiss(r["schluessel"])
                    b.z["entfallen"] += 1
        for rid in grenzen:
            k.ereignis(f"raum:{rid}", "tagesplan_geaendert", {"raum_id": rid})

    def _jede(self, zeilen: Iterable[tuple[int, dict[str, str]]], b: _Bericht, fn: Callable[[dict[str, str]], None]) -> None:  # fmt: skip
        for i, w in zeilen:
            try:
                fn(w)
            except (ValueError, Problem) as exc:
                text = exc.titel if isinstance(exc, Problem) else str(exc)
                if "isoformat" in text or "day" in text or "month" in text:
                    text = "Datum ist unlesbar"
                b.fehler.append(f"Zeile {i}: {text}")


def _wer(d: dict[str, str]) -> tuple[str, str, str]:
    return _norm(d["nachname"]), _norm(d.get("vorname", "")), d.get("geburtsdatum", "")


def _nummer(s: str) -> int | None:
    if not s.strip():
        return None
    if not re.fullmatch(r"\d{1,12}", s.strip()):
        raise ValueError("Die Patientennummer ist keine Zahl")
    return int(s) or None


def _hmac(salz: bytes, *teile: str) -> str:
    return hmac.new(salz, json.dumps(teile).encode(), hashlib.sha256).hexdigest()


def _salz(k: Kern) -> bytes:
    """In einer Transaktion aufrufen."""
    r = k.conn.execute("SELECT salz_enc FROM ordi_import_salz").fetchone()
    if r is None:
        salz = os.urandom(32).hex()
        k.conn.execute("INSERT INTO ordi_import_salz VALUES (1, ?)", (k.ver_stamm("ordi_import_salz", "salz_enc", "1", salz),))  # fmt: skip
        return bytes.fromhex(salz)
    return bytes.fromhex(k.ent_stamm("ordi_import_salz", "salz_enc", "1", r["salz_enc"]) or "")


def _hinweise(art: str, b: _Bericht) -> list[str]:
    z, u = b.z, b.unbekannt

    def liste(c: Counter[str]) -> str:
        return ", ".join(x for x, _ in c.most_common(12)) + (" …" if len(c) > 12 else "")

    h = []
    if z["behalten"]:
        h.append(
            f"{z['behalten']} Personen wurden hier angelegt oder geändert und bleiben, wie sie hier sind."
        )
    if z["entfallen"]:
        h.append(f"{z['entfallen']} früher übernommene {'Termine' if art == 'termin' else 'Karteizeilen'} stehen nicht mehr in Softdent und werden hier storniert.")  # fmt: skip
    if u["code"]:
        h.append(f"Kürzel, die im Leistungskatalog fehlen: {liste(u['code'])}. Diese Zeilen kommen als Text. Mit der Leistungsliste dazu werden daraus Leistungen.")  # fmt: skip
    elif z["als_text"]:
        h.append(f"{z['als_text']} Leistungen kommen als Text, weil Zahn oder Fläche fehlt oder nicht passt.")
    if u["behandler"]:
        h.append(f"Unbekannte Behandler:innen: {liste(u['behandler'])}. Unter „Personen“ mit diesem Kürzel anlegen, sonst steht der Name nur als Notiz dabei.")  # fmt: skip
    if u["raum"]:
        h.append(f"Neue Räume: {liste(u['raum'])}")
    if z["ohne_raum"]:
        h.append(f"{z['ohne_raum']} Termine haben keinen Raum und kommen in den ersten.")
    if z["ohne_ende"]:
        h.append(f"{z['ohne_ende']} Termine haben kein Ende und bekommen die übliche Dauer.")
    if z["datum_notiz"]:
        h.append(f"{z['datum_notiz']} unlesbare Datumsangaben stehen in der Notiz der Person.")
    return h + b.hinweise[:20]


def uebernehmen(k: Kern, s: Sitzung, dateien: list[tuple[str, bytes]], wahl: dict[str, Any], probe: bool) -> dict[str, Any]:  # fmt: skip
    """Alle Dateien auf einmal, in der richtigen Reihenfolge, alles oder nichts."""
    rolle(s, "admin")
    gelesen = []
    for name, roh in dateien:
        erste, zeilen = tabelle(name, roh)
        w = wahl.get(name) or {}
        kopf = zeilen[0]
        art = w.get("art") or erkenne(kopf)
        zuordnung = w.get("zuordnung")
        if art and zuordnung is None:
            zuordnung = _zuordnen(art, kopf)
        zuordnung = {
            f: i for f, i in (zuordnung or {}).items() if art and f in SPALTEN[art] and i < len(kopf)
        }
        gelesen.append({"datei": name, "art": art, "kopf": kopf, "erste": erste, "zeilen": zeilen[1:], "zuordnung": zuordnung,
                        "fehlt": _fehlt(art, zuordnung) if art else "Art der Liste"})  # fmt: skip
    if not probe and (offen := next((g for g in gelesen if g["fehlt"]), None)):
        raise Problem(422, "zuordnung_fehlt", f"{offen['datei']}: {offen['fehlt']} ist noch nicht zugeordnet")
    gelesen.sort(key=lambda g: ARTEN.index(g["art"]) if g["art"] else 99)
    bericht = []
    try:
        with Transaktion(k.conn):
            lauf = _Lauf(k, s)
            for g in gelesen:
                b = _Bericht()
                if not g["fehlt"]:
                    _eine_datei(lauf, g, b)
                bericht.append(_als_dict(g, b))
            if probe:
                raise _Abbruch
            audit.schreibe(k.conn, k.uhr, s.benutzer_id, "softdent_uebernommen", "praxis", "praxis",
                           {"anzahl": sum(x["neu"] + x["geaendert"] for x in bericht)}, geraet_id=s.geraet_id)  # fmt: skip
    except _Abbruch:
        pass
    return {"probe": probe, "dateien": bericht, "felder": {a: list(f) for a, f in SPALTEN.items()}}


def _eine_datei(lauf: _Lauf, g: dict[str, Any], b: _Bericht) -> None:
    def werte() -> Iterable[tuple[int, dict[str, str]]]:
        for i, z in enumerate(g["zeilen"], g["erste"] + 1):
            if any(z):
                yield i, {f: z[j].strip() if j < len(z) else "" for f, j in g["zuordnung"].items()}

    if g["art"] == "leistung":
        lauf._jede(((i, {"name": "", "preis": "", "abrechnung": "", **w}) for i, w in werte()), b,
                   lambda w: lauf.leistung(w, b))  # fmt: skip
    elif g["art"] == "patient":
        # Fußzeilen und Summen enthalten keinen Namen und keine Nummer; echte Zeilen ohne Namen sind Fehler
        nummern = [w["nr"] for _, w in werte() if re.fullmatch(r"\d{1,12}", w.get("nr", ""))]
        lauf.hoechste = max((int(n) for n in nummern), default=0)
        lauf._jede(werte(), b, lambda w: lauf.patient(w, b))
    elif g["art"] == "kartei":
        lauf.kartei(werte(), b)
    else:
        lauf.termine(werte(), b)


def _als_dict(g: dict[str, Any], b: _Bericht) -> dict[str, Any]:
    return {
        "datei": g["datei"], "art": g["art"], "fehlt": g["fehlt"], "spalten": g["kopf"], "zuordnung": g["zuordnung"],
        "beispiel": [z for z in g["zeilen"][:20] if any(z)][:3], "zeilen": sum(1 for z in g["zeilen"] if any(z)),
        **{f: b.z[f] for f in ("neu", "geaendert", "gleich", "entfallen")},
        "hinweise": _hinweise(g["art"] or "", b), "fehler": b.fehler[:50], "fehler_anzahl": len(b.fehler),
    }  # fmt: skip


# ── Dokumente ────────────────────────────────────────────────────────────
_KATEGORIE = (("Röntgen", r"roentgen|rontgen|opg|pano|\bdvt|zahnfilm|dicom"), ("Foto", r"foto"), ("Anamnese", r"anamnese"),
              ("Einverständnis", r"einverst|einwillig|aufklaerung"), ("Befund", r"befund"), ("Brief", r"brief|zuweis"))  # fmt: skip


def _ziel(lauf: _Lauf, nr: int) -> str | None:
    r = lauf.alt.get(lauf.schluessel("patient", str(nr)))
    return str(r["ziel_id"]) if r else None


def _person_zum_pfad(lauf: _Lauf, pfad: str, ordner_ist_nummer: bool) -> str | None:
    """Sicher ist nur Nummer und Nachname im selben Ordner- oder Dateinamen. Eine Nummer allein könnte auch ein
    Jahr oder eine Bildnummer sein, deshalb zählt sie nur, wenn die Ordination das ausdrücklich so angibt."""
    teile = PurePosixPath(pfad.replace("\\", "/")).parts
    for teil in reversed(teile):
        for nr in re.findall(r"(?<!\d)\d{1,12}(?!\d)", teil):
            pid = _ziel(lauf, int(nr))
            if pid and re.search(rf"(?<![a-z]){re.escape(_norm(lauf.personen[pid]['nachname']))}(?![a-z])", _norm(teil)):  # fmt: skip
                return str(pid)
    if ordner_ist_nummer:
        # Der letzte Ordner, dessen Name nur aus der Nummer besteht
        for teil in reversed(teile[:-1]):
            if re.fullmatch(r"\d{1,12}", teil):
                return _ziel(lauf, int(teil))
    return None


def dokumente_pruefen(k: Kern, s: Sitzung, pfade: list[str], ordner_ist_nummer: bool) -> list[dict[str, Any] | None]:  # fmt: skip
    rolle(s, "admin")
    with Transaktion(k.conn):
        lauf = _Lauf(k, s)
    nummern = {pid: nr for nr, pid in lauf.nummern.items()}
    erg: list[dict[str, Any] | None] = []
    for p in pfade:
        pid = _person_zum_pfad(lauf, p, ordner_ist_nummer)
        erg.append(
            {"id": pid, "nr": nummern[pid], "name": patienten.anzeigename(lauf.personen[pid])}
            if pid
            else None
        )
    return erg


def dokument(k: Kern, s: Sitzung, pid: str, pfad: str, typ: str, tag: str, daten: bytes) -> bool:
    """Legt ein Dokument ab. False, wenn dasselbe Dokument bei dieser Person schon übernommen wurde."""
    rolle(s, "admin")
    with Transaktion(k.conn):
        salz = _salz(k)
    key = _hmac(salz, "dokument", pid, hashlib.sha256(daten).hexdigest())
    if k.conn.execute("SELECT 1 FROM ordi_import WHERE schluessel = ?", (key,)).fetchone():
        return False
    heute_ = heute(k).isoformat()
    try:
        tag = min(lies_datum(tag) or heute_, heute_)
    except ValueError:
        tag = heute_
    kategorie = next((n for n, muster in _KATEGORIE if re.search(muster, _norm(pfad))), "Sonstiges")
    # Ein reines Admin-Konto gehört nicht zum Team, darf aber übernehmen
    wer = replace(s, rollen=[*s.rollen, "verwaltung"])
    did = akte.dokument_ablegen(
        k, wer, pid, PurePosixPath(pfad.replace("\\", "/")).name, typ, kategorie, daten
    )
    with Transaktion(k.conn):
        k.conn.execute("UPDATE ordi_dokument SET datum = ? WHERE id = ?", (tag, did))
        k.conn.execute(
            "INSERT INTO ordi_import (schluessel, art, ziel_id, am) VALUES (?,'dokument',?,?)",
            (key, did, k.uhr.iso()),
        )
    return True


# ── Stand ────────────────────────────────────────────────────────────────
def stand(k: Kern, s: Sitzung) -> dict[str, Any]:
    """Zahlen für die Schritte in der Oberfläche."""
    rolle(s, "admin")
    zahl = {r["art"]: r["n"] for r in k.conn.execute("SELECT art, COUNT(*) AS n FROM ordi_import GROUP BY art")}  # fmt: skip

    def eins(sql: str) -> Any:
        return k.conn.execute(sql).fetchone()[0]

    return {
        **{a: zahl.get(a, 0) for a in (*ARTEN, "dokument")},
        "zuletzt": eins("SELECT MAX(am) FROM ordi_import"),
        "aerzte": eins("SELECT COUNT(*) FROM benutzer WHERE aktiv = 1 AND rollen LIKE '%arzt%'"),
        "ohne_preis": eins("SELECT COUNT(*) FROM ordi_leistung WHERE aktiv = 1 AND abrechnung = 'P' AND preis_cent = 0"),
    }  # fmt: skip
