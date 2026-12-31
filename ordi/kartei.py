"""Kartei, Zahnstatus und Leistungskatalog.

Eine Karteizeile wird nie überschrieben: Eine Korrektur legt eine neue Zeile an und verweist von der alten
darauf, Löschen markiert nur. So bleibt die Dokumentation nachvollziehbar (Ansicht „Historie“).
"""

from __future__ import annotations

import json
import re
from typing import Any

from chairside import audit
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import ulid

from ordi.basis import datum, kuerzel, rolle, team

FDI = re.compile(r"^([1-4][1-8]|[5-8][1-5])$")
FLAECHEN = "MODBPLIVZ"
ARTEN = ("leistung", "text", "status", "planrot", "plangelb")
STATUS = (
    "karies", "fehlt", "fuellung", "komposit", "krone", "brueckenglied", "implantat", "wurzel", "stift",
    "inlay", "veneer", "ersetzt", "retiniert", "gelockert", "gesund",
)  # fmt: skip


# ── Katalog ──────────────────────────────────────────────────────────────
def katalog(k: Kern) -> list[dict[str, Any]]:
    return [dict(r) for r in k.conn.execute("SELECT * FROM ordi_leistung ORDER BY sort, code")]


def katalog_setzen(k: Kern, s: Sitzung, code: str, w: dict[str, Any]) -> list[dict[str, Any]]:
    rolle(s, "admin", "arzt", "verwaltung")
    code = code.strip()
    if not re.fullmatch(r"[^\s,;/]{1,8}", code):
        raise Problem(422, "code_ungueltig", "Kürzel: 1 bis 8 Zeichen ohne Leerzeichen")
    if w["leiste"] not in ("oben", "unten", "raster", "keine") or w["abrechnung"] not in ("K", "P"):
        raise Problem(422, "wert_ungueltig", "Leiste oder Abrechnung ist ungültig")
    felder = ("name", "leiste", "gruppe", "farbe", "symbol", "zahn", "flaechen", "abrechnung", "preis_cent",
              "chairside", "aktiv")  # fmt: skip
    werte = [int(w[f]) if isinstance(w[f], bool) else w[f] for f in felder]
    with Transaktion(k.conn):
        sort = k.conn.execute("SELECT COALESCE(MAX(sort),0)+1 FROM ordi_leistung").fetchone()[0]
        k.conn.execute(
            f"INSERT INTO ordi_leistung (code, sort, {', '.join(felder)}) VALUES (?,?{',?' * len(felder)})"
            f" ON CONFLICT(code) DO UPDATE SET {', '.join(f'{f} = excluded.{f}' for f in felder)}",
            (code, sort, *werte),
        )
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "katalog_geaendert", "leistung", code, geraet_id=s.geraet_id
        )
    return katalog(k)


# ── Kartei ───────────────────────────────────────────────────────────────
def pruefe_inhalt(k: Kern, art: str, w: dict[str, Any]) -> dict[str, Any]:
    zahn = str(w.get("zahn") or "").strip()
    if zahn and not FDI.match(zahn):
        raise Problem(422, "zahn_ungueltig", f"Zahn {zahn} gibt es im FDI-Schema nicht")
    fl = "".join(dict.fromkeys(str(w.get("flaechen") or "").upper()))
    if any(c not in FLAECHEN for c in fl):
        raise Problem(422, "flaechen_ungueltig", "Flächen: M, O, D, B, L, P, I, V, Z")
    code = str(w.get("code") or "").strip()
    text = str(w.get("text") or "").strip()[:8000]
    if art == "status":
        if code not in STATUS or not zahn:
            raise Problem(422, "status_ungueltig", "Zahnstatus braucht einen Zahn und einen bekannten Befund")
    elif art == "text":
        if not text:
            raise Problem(422, "text_fehlt", "Der Text ist leer")
    else:
        r = k.conn.execute("SELECT * FROM ordi_leistung WHERE code = ?", (code,)).fetchone()
        if r is None:
            raise Problem(422, "code_unbekannt", f"Das Kürzel {code or '(leer)'} gibt es im Katalog nicht")
        if r["zahn"] and not zahn:
            raise Problem(422, "zahn_fehlt", f"{code} braucht einen Zahn")
        if r["flaechen"] and not fl and art == "leistung":
            raise Problem(422, "flaechen_fehlen", f"{code} braucht mindestens eine Fläche")
        text = text or r["name"]
    return {"zahn": zahn, "flaechen": fl, "code": code, "text": text,
            "begruendung": str(w.get("begruendung") or "").strip()[:1000]}  # fmt: skip


def schreibe_zeile(
    k: Kern, patient_id: str, akteur: str, art: str, inhalt: dict[str, Any], *, datum_: str,
    abrechnung: str | None, betrag_cent: int, behandler_id: str | None, quelle: str = "manuell",
    behandlung_id: str | None = None,
) -> str:  # fmt: skip
    """In einer Transaktion aufrufen."""
    kid = ulid(k.uhr)
    k.conn.execute(
        "INSERT INTO ordi_kartei (id, patient_id, datum, art, abrechnung, betrag_cent, inhalt_enc, behandler_id,"
        " quelle, behandlung_id, erstellt_von, erstellt_am) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (kid, patient_id, datum_, art, abrechnung, betrag_cent, k.ver_stamm("ordi_kartei", "inhalt_enc", kid, inhalt),
         behandler_id, quelle, behandlung_id, akteur, k.uhr.iso()),
    )  # fmt: skip
    return kid


def _werte(k: Kern, s: Sitzung, w: dict[str, Any]) -> dict[str, Any]:
    art = w.get("art") or "leistung"
    if art not in ARTEN:
        raise Problem(422, "art_ungueltig", "Unbekannte Art der Karteizeile")
    inhalt = pruefe_inhalt(k, art, w)
    abrechnung, betrag = None, 0
    if art == "leistung":
        r = k.conn.execute("SELECT * FROM ordi_leistung WHERE code = ?", (inhalt["code"],)).fetchone()
        abrechnung = w.get("abrechnung") or r["abrechnung"]
        if abrechnung not in ("K", "P"):
            raise Problem(422, "abrechnung_ungueltig", "Abrechnung muss K (Kasse) oder P (privat) sein")
        betrag = r["preis_cent"] if w.get("betrag_cent") is None else int(w["betrag_cent"])
        if betrag < 0:
            raise Problem(422, "betrag_ungueltig", "Der Betrag darf nicht negativ sein")
    behandler = w.get("behandler_id") or (s.benutzer_id if s.hat("arzt") else None)
    if behandler and not k.conn.execute("SELECT 1 FROM benutzer WHERE id = ?", (behandler,)).fetchone():
        raise nicht_gefunden("Behandler:in")
    return {"art": art, "inhalt": inhalt, "abrechnung": abrechnung, "betrag_cent": betrag,
            "datum_": datum(w.get("datum"), k), "behandler_id": behandler}  # fmt: skip


def eintragen(k: Kern, s: Sitzung, pid: str, zeilen: list[dict[str, Any]]) -> list[str]:
    """Eine oder mehrere Zeilen (z. B. derselbe Code für mehrere Zähne), alles oder nichts."""
    rolle(s, "arzt", "assistenz")
    if not k.conn.execute("SELECT 1 FROM patient WHERE id = ?", (pid,)).fetchone():
        raise nicht_gefunden("Patient:in")
    werte = [_werte(k, s, z) for z in zeilen]
    with Transaktion(k.conn):
        ids = [schreibe_zeile(k, pid, s.benutzer_id, **w) for w in werte]
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "kartei_eingetragen", "patient", pid, {"anzahl": len(ids)},
                       geraet_id=s.geraet_id)  # fmt: skip
    return ids


def _aenderbar(k: Kern, kid: str) -> Any:
    r = k.conn.execute("SELECT * FROM ordi_kartei WHERE id = ?", (kid,)).fetchone()
    if r is None:
        raise nicht_gefunden("Karteizeile")
    if r["storniert_am"] or r["ersetzt_durch"]:
        raise Problem(409, "version_veraltet", "Diese Zeile wurde inzwischen geändert, bitte neu laden")
    if r["rechnung_id"]:
        raise Problem(409, "verrechnet", "Die Leistung ist verrechnet. Zuerst die Honorarnote stornieren")
    return r


def aendern(k: Kern, s: Sitzung, kid: str, w: dict[str, Any]) -> str:
    rolle(s, "arzt", "assistenz")
    with Transaktion(k.conn):
        r = _aenderbar(k, kid)
        alt = inhalt_von(k, r)
        neu = _werte(k, s, {
            **alt, "datum": r["datum"], "abrechnung": r["abrechnung"], "betrag_cent": r["betrag_cent"],
            "behandler_id": r["behandler_id"], **w, "art": r["art"],
        })  # fmt: skip
        nid = schreibe_zeile(k, r["patient_id"], s.benutzer_id, quelle=r["quelle"],
                             behandlung_id=r["behandlung_id"], **neu)  # fmt: skip
        k.conn.execute("UPDATE ordi_kartei SET ersetzt_durch = ? WHERE id = ?", (nid, kid))
        k.conn.execute("UPDATE ordi_plan_position SET kartei_id = ? WHERE kartei_id = ?", (nid, kid))
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "kartei_geaendert", "kartei", kid, {"nach": nid},
                       geraet_id=s.geraet_id)  # fmt: skip
    return nid


def loeschen(k: Kern, s: Sitzung, kid: str) -> None:
    rolle(s, "arzt", "assistenz")
    with Transaktion(k.conn):
        _aenderbar(k, kid)
        k.conn.execute(
            "UPDATE ordi_kartei SET storniert_am = ?, storniert_von = ? WHERE id = ?",
            (k.uhr.iso(), s.benutzer_id, kid),
        )
        # Aus dem Heilkostenplan übernommene Position ist damit wieder offen
        k.conn.execute("UPDATE ordi_plan_position SET kartei_id = NULL WHERE kartei_id = ?", (kid,))
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "kartei_geloescht", "kartei", kid, geraet_id=s.geraet_id)


def inhalt_von(k: Kern, r: Any) -> dict[str, Any]:
    erg: dict[str, Any] = json.loads(
        k.ent_stamm("ordi_kartei", "inhalt_enc", r["id"], r["inhalt_enc"]) or "{}"
    )
    return erg


def zeile(k: Kern, r: Any, namen: dict[str, str]) -> dict[str, Any]:
    return {
        "id": r["id"], "datum": r["datum"], "art": r["art"], "abrechnung": r["abrechnung"],
        "betrag_cent": r["betrag_cent"], **inhalt_von(k, r), "behandler_id": r["behandler_id"],
        "behandler": namen.get(r["behandler_id"] or "", ""), "quelle": r["quelle"],
        "behandlung_id": r["behandlung_id"], "rechnung_id": r["rechnung_id"],
        "erstellt_von": namen.get(r["erstellt_von"], r["erstellt_von"]), "erstellt_am": r["erstellt_am"],
        "storniert": bool(r["storniert_am"]), "ersetzt": bool(r["ersetzt_durch"]),
    }  # fmt: skip


def liste(k: Kern, s: Sitzung, pid: str, historie: bool = False) -> list[dict[str, Any]]:
    team(s)
    sql = "SELECT * FROM ordi_kartei WHERE patient_id = ?"
    if not historie:
        sql += " AND storniert_am IS NULL AND ersetzt_durch IS NULL"
    namen = kuerzel(k)
    return [zeile(k, r, namen) for r in k.conn.execute(sql + " ORDER BY datum, erstellt_am, rowid", (pid,))]


def leistungsliste(k: Kern, s: Sitzung, von: str, bis: str) -> list[dict[str, Any]]:
    """Tagesliste / Leistungsliste: alle gültigen Zeilen eines Zeitraums mit Patient:in."""
    team(s)
    von, bis = datum(von, k), datum(bis, k)
    namen = kuerzel(k)
    return [
        {**zeile(k, r, namen), "patient_id": r["patient_id"]}
        for r in k.conn.execute(
            "SELECT * FROM ordi_kartei WHERE datum BETWEEN ? AND ? AND art IN ('leistung','text')"
            " AND storniert_am IS NULL AND ersetzt_durch IS NULL ORDER BY datum, patient_id, erstellt_am, rowid",
            (von, bis),
        )
    ]
