"""Datenbank-Migrationen, Einstellungen und kleine Hilfen für alle Fachmodule."""

from __future__ import annotations

import csv
import json
import sqlite3
from datetime import date
from importlib import resources
from typing import Any

from chairside.auth import WIEN, Sitzung
from chairside.db import _anweisungen
from chairside.fehler import Problem, rolle_fehlt
from chairside.kern import Kern

STANDARD: dict[str, Any] = {
    "praxis_name": "Ordination Heidler",
    "praxis_zusatz": "",
    "adresse": "",
    "telefon": "",
    "email": "",
    "uid": "",
    "iban": "",
    "bank": "",
    "zahlungsziel_tage": 14,
    "rechnung_fusstext": "Umsatzsteuerfrei gemäß § 6 Abs. 1 Z 19 UStG.",
    "kalender_von": "07:00",
    "kalender_bis": "19:00",
    "kalender_raster_min": 15,
    "chairside": True,
    "sms": False,
    "sms_stunden": 26,
    "sms_von": "08:00",
    "sms_bis": "20:00",
    "sms_absender": "",
    "sms_text": "Erinnerung: Ihr Termin ist am {datum} um {uhrzeit} Uhr. Bei Verhinderung bitte anrufen: {telefon}. {ordination}",
}


def migriere(conn: sqlite3.Connection) -> list[str]:
    """Spielt fehlende Migrationen der Ordinationssoftware ein (eigene Zählung neben Chairside)."""
    conn.execute("CREATE TABLE IF NOT EXISTS ordi_schema (nr INTEGER PRIMARY KEY, name TEXT NOT NULL)")
    vorhanden = {r[0] for r in conn.execute("SELECT nr FROM ordi_schema")}
    neu = []
    ordner = resources.files(__package__).joinpath("migrationen")
    for datei in sorted((d for d in ordner.iterdir() if d.name.endswith(".sql")), key=lambda d: d.name):
        nr = int(datei.name.split("_", 1)[0])
        if nr in vorhanden:
            continue
        conn.execute("BEGIN IMMEDIATE")
        try:
            for anweisung in _anweisungen(datei.read_text(encoding="utf-8")):
                conn.execute(anweisung)
            if nr == 1:
                _katalog_anlegen(conn)
            conn.execute("INSERT INTO ordi_schema (nr, name) VALUES (?, ?)", (nr, datei.name))
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        neu.append(datei.name)
    return neu


def _katalog_anlegen(conn: sqlite3.Connection) -> None:
    """Startkatalog mit Kürzeln wie auf der Softdent-Leiste. Ohne Preise: Die trägt die Ordination ein."""
    text = resources.files(__package__).joinpath("katalog.csv").read_text(encoding="utf-8")
    for sort, z in enumerate(csv.DictReader(text.splitlines(), delimiter=";"), 1):
        conn.execute(
            "INSERT INTO ordi_leistung (code, name, leiste, gruppe, sort, farbe, symbol, zahn, flaechen,"
            " abrechnung, chairside) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (z["code"], z["name"], z["leiste"], z["gruppe"], sort, z["farbe"], z["symbol"], int(z["zahn"]),
             int(z["flaechen"]), z["abrechnung"], z["chairside"]),
        )  # fmt: skip


def einstellungen(k: Kern) -> dict[str, Any]:
    werte = dict(STANDARD)
    for r in k.conn.execute("SELECT * FROM ordi_einstellung"):
        werte[r["schluessel"]] = json.loads(r["wert"])
    return werte


def chairside_an(k: Kern) -> bool:
    return bool(einstellungen(k)["chairside"])


def heute(k: Kern) -> date:
    return k.uhr.jetzt().astimezone(WIEN).date()


def rolle(s: Sitzung, *rollen: str) -> None:
    if not s.hat(*rollen):
        raise rolle_fehlt()


def team(s: Sitzung) -> None:
    rolle(s, "arzt", "assistenz", "verwaltung")


def datum(wert: str | None, k: Kern) -> str:
    """Prüft ein Datum JJJJ-MM-TT; leer = heute."""
    if not wert:
        return heute(k).isoformat()
    try:
        return date.fromisoformat(wert).isoformat()
    except ValueError as exc:
        raise Problem(422, "datum_ungueltig", "Datum bitte als TT.MM.JJJJ angeben") from exc


def kuerzel(k: Kern) -> dict[str, str]:
    """Benutzer-ID → Kürzel, für Listen."""
    return {r["id"]: r["kuerzel"] for r in k.conn.execute("SELECT id, kuerzel FROM benutzer")}
