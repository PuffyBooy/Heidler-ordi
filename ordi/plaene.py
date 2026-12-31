"""Heilkostenpläne mit Varianten (Reiter „Planung“)."""

from __future__ import annotations

import json
from typing import Any

from chairside import audit
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import ulid

from ordi import kartei
from ordi.basis import datum, rolle, team

STATUS = ("offen", "angenommen", "abgelehnt", "erledigt")


def _plan(k: Kern, plan_id: str) -> Any:
    p = k.conn.execute("SELECT * FROM ordi_plan WHERE id = ? AND geloescht_am IS NULL", (plan_id,)).fetchone()
    if p is None:
        raise nicht_gefunden("Heilkostenplan")
    return p


def liste(k: Kern, s: Sitzung, pid: str) -> list[dict[str, Any]]:
    team(s)
    erg = []
    for p in k.conn.execute(
        "SELECT * FROM ordi_plan WHERE patient_id = ? AND geloescht_am IS NULL ORDER BY nr", (pid,)
    ).fetchall():
        pos = []
        for x in k.conn.execute(
            "SELECT * FROM ordi_plan_position WHERE plan_id = ? AND geloescht_am IS NULL ORDER BY erstellt_am, rowid",
            (p["id"],),
        ):
            inhalt = json.loads(
                k.ent_stamm("ordi_plan_position", "inhalt_enc", x["id"], x["inhalt_enc"]) or "{}"
            )
            pos.append({"id": x["id"], **inhalt, "betrag_cent": x["betrag_cent"],
                        "erledigt": x["kartei_id"] is not None})  # fmt: skip
        erg.append({
            "id": p["id"], "nr": p["nr"], "datum": p["datum"], "status": p["status"],
            "name": k.ent_stamm("ordi_plan", "name_enc", p["id"], p["name_enc"]), "positionen": pos,
            "summe_cent": sum(x["betrag_cent"] for x in pos),
        })  # fmt: skip
    return erg


def anlegen(k: Kern, s: Sitzung, pid: str, name: str, kopie_von: str | None = None) -> str:
    """Neue Variante; mit `kopie_von` werden die Positionen einer bestehenden übernommen."""
    rolle(s, "arzt", "assistenz")
    if not k.conn.execute("SELECT 1 FROM patient WHERE id = ?", (pid,)).fetchone():
        raise nicht_gefunden("Patient:in")
    alt = next((p for p in liste(k, s, pid) if p["id"] == kopie_von), None) if kopie_von else None
    if kopie_von and alt is None:
        raise nicht_gefunden("Heilkostenplan")
    plan_id = ulid(k.uhr)
    with Transaktion(k.conn):
        nr = k.conn.execute(
            "SELECT COALESCE(MAX(nr),0)+1 FROM ordi_plan WHERE patient_id = ?", (pid,)
        ).fetchone()[0]
        name = name.strip()[:120] or f"Variante {nr}"
        k.conn.execute(
            "INSERT INTO ordi_plan (id, patient_id, nr, datum, name_enc, erstellt_von, erstellt_am)"
            " VALUES (?,?,?,?,?,?,?)",
            (plan_id, pid, nr, datum(None, k), k.ver_stamm("ordi_plan", "name_enc", plan_id, name),
             s.benutzer_id, k.uhr.iso()),
        )  # fmt: skip
        for x in alt["positionen"] if alt else []:
            _position(k, plan_id, {f: x[f] for f in ("zahn", "flaechen", "code", "text", "begruendung")},
                      x["betrag_cent"])  # fmt: skip
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "plan_angelegt", "plan", plan_id, geraet_id=s.geraet_id)
    return plan_id


def _position(k: Kern, plan_id: str, inhalt: dict[str, Any], betrag: int) -> str:
    xid = ulid(k.uhr)
    k.conn.execute(
        "INSERT INTO ordi_plan_position (id, plan_id, inhalt_enc, betrag_cent, erstellt_am) VALUES (?,?,?,?,?)",
        (xid, plan_id, k.ver_stamm("ordi_plan_position", "inhalt_enc", xid, inhalt), betrag, k.uhr.iso()),
    )
    return xid


def aendern(k: Kern, s: Sitzung, plan_id: str, name: str | None, status: str | None, loeschen: bool) -> None:
    rolle(s, "arzt", "assistenz")
    if status is not None and status not in STATUS:
        raise Problem(422, "status_ungueltig", "Status muss offen, angenommen, abgelehnt oder erledigt sein")
    with Transaktion(k.conn):
        _plan(k, plan_id)
        if name is not None and name.strip():
            k.conn.execute("UPDATE ordi_plan SET name_enc = ? WHERE id = ?",
                           (k.ver_stamm("ordi_plan", "name_enc", plan_id, name.strip()[:120]), plan_id))  # fmt: skip
        if status is not None:
            k.conn.execute("UPDATE ordi_plan SET status = ? WHERE id = ?", (status, plan_id))
        if loeschen:
            k.conn.execute("UPDATE ordi_plan SET geloescht_am = ? WHERE id = ?", (k.uhr.iso(), plan_id))
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "plan_geloescht" if loeschen else "plan_geaendert", "plan",
                       plan_id, {"status": status} if status else None, geraet_id=s.geraet_id)  # fmt: skip


def positionen_dazu(k: Kern, s: Sitzung, plan_id: str, zeilen: list[dict[str, Any]]) -> list[str]:
    rolle(s, "arzt", "assistenz")
    _plan(k, plan_id)
    fertig = []
    for z in zeilen:
        inhalt = kartei.pruefe_inhalt(k, "planrot", z)  # wie Leistung, Flächen dürfen beim Planen fehlen
        preis = k.conn.execute(
            "SELECT preis_cent FROM ordi_leistung WHERE code = ?", (inhalt["code"],)
        ).fetchone()[0]
        betrag = preis if z.get("betrag_cent") is None else int(z["betrag_cent"])
        if betrag < 0:
            raise Problem(422, "betrag_ungueltig", "Der Betrag darf nicht negativ sein")
        fertig.append((inhalt, betrag))
    with Transaktion(k.conn):
        ids = [_position(k, plan_id, i, b) for i, b in fertig]
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "plan_position", "plan", plan_id, {"anzahl": len(ids)},
                       geraet_id=s.geraet_id)  # fmt: skip
    return ids


def _offene_position(k: Kern, xid: str) -> Any:
    x = k.conn.execute(
        "SELECT x.*, p.patient_id FROM ordi_plan_position x JOIN ordi_plan p ON p.id = x.plan_id"
        " WHERE x.id = ? AND x.geloescht_am IS NULL AND p.geloescht_am IS NULL",
        (xid,),
    ).fetchone()
    if x is None:
        raise nicht_gefunden("Position")
    if x["kartei_id"]:
        raise Problem(409, "schon_erledigt", "Diese Position ist schon in der Kartei")
    return x


def position_loeschen(k: Kern, s: Sitzung, xid: str) -> None:
    rolle(s, "arzt", "assistenz")
    with Transaktion(k.conn):
        _offene_position(k, xid)
        k.conn.execute("UPDATE ordi_plan_position SET geloescht_am = ? WHERE id = ?", (k.uhr.iso(), xid))
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "plan_position_geloescht", "plan", xid, geraet_id=s.geraet_id
        )


def in_kartei(k: Kern, s: Sitzung, xid: str) -> str:
    """Geplante Leistung wurde heute gemacht: Karteizeile mit dem Preis aus dem Plan."""
    rolle(s, "arzt", "assistenz")
    with Transaktion(k.conn):
        x = _offene_position(k, xid)
        inhalt = json.loads(k.ent_stamm("ordi_plan_position", "inhalt_enc", xid, x["inhalt_enc"]) or "{}")
        kid = kartei.schreibe_zeile(
            k, x["patient_id"], s.benutzer_id, "leistung", inhalt, datum_=datum(None, k), abrechnung="P",
            betrag_cent=x["betrag_cent"], behandler_id=s.benutzer_id if s.hat("arzt") else None, quelle="plan",
        )  # fmt: skip
        k.conn.execute("UPDATE ordi_plan_position SET kartei_id = ? WHERE id = ?", (kid, xid))
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "kartei_eingetragen", "patient", x["patient_id"],
                       {"quelle": "plan", "anzahl": 1}, geraet_id=s.geraet_id)  # fmt: skip
    return kid
