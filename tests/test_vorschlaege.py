"""Schalter für Chairside und die Vorschläge aus dem freigegebenen Gespräch."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import pytest

from chairside.zeit import iso
from ordi import vorschlaege
from ordi.vorschlaege import _befunde, _positionen
from tests.conftest import Ordi


def gespraech(o: Ordi, freigeben: bool = True) -> tuple[str, str]:
    pid = o.pid()
    t = o.akte(pid)["termine"][0]
    o.arzt.post(f"/patienten/{pid}/einwilligungen", {"umfang": {"aufnahme": True}, "form": "papier_scan"})
    bid = o.ruf("POST", "/test/beispiel", {"termin_id": t["id"]})["id"]
    o.worker.bis_leer()
    if freigeben:
        gib_frei(o, bid)
    return pid, bid


def gib_frei(o: Ordi, bid: str) -> None:
    for r in o.arzt.get(f"/behandlungen/{bid}/rueckfragen"):
        if not r["beantwortet"]:
            o.arzt.post(f"/behandlungen/{bid}/rueckfragen/{r['id']}/antwort", {"art": "bestaetigt"}, idempotent=True)  # fmt: skip
    o.arzt.freigeben(bid, pin="482916")


def schalte(o: Ordi, an: bool, status: int = 200) -> Any:
    return o.ruf("PUT", "/einstellungen", {"chairside": an}, status, g=o.admin)


def test_vorschlaege_uebernehmen(o: Ordi) -> None:
    pid, _ = gespraech(o)
    a = o.akte(pid)
    v = {x["art"]: x for x in a["vorschlaege"]}
    assert len(a["vorschlaege"]) == 3 and len(o.akte(pid)["vorschlaege"]) == 3
    # Ohne Klick steht nichts im Zahnschema, im Plan oder im Kalender
    assert not any(z["art"] == "status" and z["zahn"] == "14" for z in a["kartei"])
    assert len(a["plaene"]) == 1 and len(a["termine"]) == 1
    # 36 wurde heute behandelt und 17 ist nicht eindeutig: nur 14 wird vorgeschlagen
    b = v["befund"]
    assert (b["zahn"], b["flaechen"], b["code"]) == ("14", "D", "karies")
    o.ruf("POST", f"/vorschlaege/{b['id']}/annehmen", {"status": b}, 403, g=o.ass)
    o.ruf("POST", f"/vorschlaege/{b['id']}/annehmen", {"status": b})
    o.ruf("POST", f"/vorschlaege/{b['id']}/annehmen", {"status": b}, 409)

    p = [(x["zahn"], x["codes"], x["flaechen"], x["alternative"]) for x in v["plan"]["positionen"]]
    assert p == [("17", ["VKK"], "", False), ("14", ["K1"], "D", False)]
    zeilen = [{**x, "code": x["codes"][0]} for x in v["plan"]["positionen"]]
    pfad = f"/vorschlaege/{v['plan']['id']}/annehmen"
    o.ruf("POST", pfad, {"positionen": [{**zeilen[0], "code": "gibtsnicht"}]}, 422, g=o.ass)
    assert len(o.akte(pid)["plaene"]) == 1  # alles oder nichts, kein leerer Plan
    o.ruf("POST", pfad, {"positionen": zeilen}, g=o.ass)
    plan = o.akte(pid)["plaene"][-1]
    assert plan["name"] == "Aus Gespräch vom 11.01.2027" and plan["summe_cent"] == 55000

    t = v["termin"]
    assert (t["von"], t["art_id"], t["zweck"]) == ("2027-01-25", "behandlung", "Kompositfüllung 14")
    w = {"datum": t["von"], "von": "08:00", "bis": "08:30", "raum_id": "R1", "art_id": t["art_id"]}
    o.ruf("POST", f"/vorschlaege/{t['id']}/annehmen", {"termin": w}, g=o.ass)
    a = o.akte(pid)
    assert a["vorschlaege"] == [] and any(x["datum"] == "2027-01-25" for x in a["termine"])
    assert any(z["art"] == "status" and z["zahn"] == "14" and z["code"] == "karies" for z in a["kartei"])
    offen = {x["art"] for x in o.arzt.get("/aufgaben") if x["status"] == "offen"}
    assert offen == {"kostenvoranschlag"}  # schicken muss ihn noch jemand
    assert o.k.conn.execute("SELECT COUNT(*) FROM ordi_vorschlag WHERE inhalt_enc IS NOT NULL").fetchone()[0] == 0  # fmt: skip


def test_vorschlag_verwerfen_und_frist(o: Ordi) -> None:
    pid, _ = gespraech(o)
    v = o.akte(pid)["vorschlaege"]
    assert o.ruf("GET", "/chairside")["vorschlaege"][0]["anzahl"] == 3
    o.ruf("POST", f"/vorschlaege/{v[0]['id']}/verwerfen")
    assert vorschlaege.loeschlauf(o.k) == 0 and len(o.akte(pid)["vorschlaege"]) == 2
    o.uhr.t += timedelta(days=31)
    assert vorschlaege.loeschlauf(o.k) == 2
    assert o.k.conn.execute("SELECT 1 FROM ordi_vorschlag WHERE inhalt_enc IS NOT NULL").fetchone() is None


def test_schalter(o: Ordi) -> None:
    o.ruf("PUT", "/einstellungen", {"chairside": False}, 403, g=o.arzt)
    pid, bid = gespraech(o, freigeben=False)
    termin = o.akte(pid)["termine"][0]["id"]
    o.k.conn.execute("UPDATE behandlung SET status = 'aufnahme' WHERE id = ?", (bid,))
    assert schalte(o, False, 409)["code"] == "aufnahme_laeuft"
    o.k.conn.execute("UPDATE behandlung SET status = 'rueckfragen' WHERE id = ?", (bid,))
    assert o.ruf("GET", "/chairside/offen", g=o.admin)["entwuerfe"] == 1
    o.ruf("GET", "/chairside/offen", status=403)
    assert schalte(o, False)["chairside"] is False
    # Weder am PC noch am iPad startet etwas Neues, der Rest der Software läuft
    assert o.ruf("POST", "/test/beispiel", {"termin_id": termin}, 409)["code"] == "chairside_aus"
    r = o.c.post("/api/v1/behandlungen", json={"termin_id": termin}, headers=o.arzt._kopf())
    assert (r.status_code, r.json()["code"]) == (409, "chairside_aus")
    o.ruf("POST", f"/patienten/{pid}/kartei", {"zeilen": [{"code": "Kon"}]})
    # Wieder an: der offene Entwurf ist noch da und geht weiter
    schalte(o, True)
    gib_frei(o, bid)
    assert len(o.akte(pid)["vorschlaege"]) == 3
    vid = o.akte(pid)["vorschlaege"][0]["id"]
    schalte(o, False)
    a = o.akte(pid)
    assert a["vorschlaege"] == [] and any(z["quelle"] == "chairside" for z in a["kartei"])
    o.ruf("POST", f"/vorschlaege/{vid}/verwerfen", status=409)


def test_loeschfristen_laufen_auch_ausgeschaltet(o: Ordi) -> None:
    _, bid = gespraech(o, freigeben=False)
    o.k.conn.execute("UPDATE behandlung SET aufnahme_start = ? WHERE id = ?", (iso(o.uhr.jetzt()), bid))
    pfad = o.k.audio_pfad(bid)
    pfad.write_bytes(b"x")
    schalte(o, False)
    o.uhr.t += timedelta(days=o.k.e.server.frist_audio_tage, hours=1)
    o.worker.ein_schritt()
    assert not pfad.exists()


@pytest.mark.parametrize(("text", "erwartet"), [
    ("Karies distal", "karies"), ("Füllung undicht, Karies", "karies"), ("Kompositfüllung insuffizient", "komposit"),
    ("Krone in Ordnung", "krone"), ("fehlt", "fehlt"), ("Zahn retiniert", "retiniert"), ("wurzelbehandelt", "wurzel"),
    ("Verdacht auf Karies", None), ("keine Karies", None), ("Krone empfohlen", None), ("schaut nicht gut aus", None),
    ("Füllung fehlt", None), ("klinische Krone frakturiert", None), ("stark zerstört", None),
])  # fmt: skip
def test_befund_regeln(text: str, erwartet: str | None) -> None:
    erg = _befunde({"befunde": [{"zahn_fdi": "26", "flaechen": [], "beschreibung": text}]}, {})
    assert [x["code"] for x in erg] == ([erwartet] if erwartet else [])


def test_befund_schon_im_schema_oder_behandelt() -> None:
    i = {"befunde": [{"zahn_fdi": "26", "flaechen": ["O"], "beschreibung": "Karies"}]}
    assert _befunde(i, {("26", "karies"): "MO"}) == [] and len(_befunde(i, {("26", "karies"): "D"})) == 1
    assert _befunde({**i, "therapie": [{"typ": "fuellung", "zahn_fdi": "26"}]}, {}) == []


def test_plan_regeln(o: Ordi) -> None:
    katalog = {r["code"]: r for r in o.k.conn.execute("SELECT * FROM ordi_leistung")}

    def p(**inhalt: Any) -> list[tuple[str, list[str], bool]]:
        return [(x["zahn"], x["codes"], x["alternative"]) for x in _positionen(inhalt, katalog)]

    def auf(thema: str, inhalt: str, **rest: Any) -> dict[str, Any]:
        return {"aufklaerung": [{"thema": thema, "inhalt": inhalt, **rest}]}

    krone = ["VKK", "VMK", "VGK"]
    assert p(**auf("Versorgung Zahn 47", "Krone oder große Kompositfüllung")) == [
        ("47", krone, False), ("47", ["K1", "K2", "KM"], True)]  # fmt: skip
    assert p(**auf("Krone 47", "x", zustimmung={"ergebnis": "abgelehnt"})) == []
    assert p(**auf("Zahn 47", "keine Krone nötig")) == []
    assert p(**auf("Füllung", "neue Kompositfüllung statt der alten Füllung"),
             therapie=[{"typ": "fuellung", "zahn_fdi": "36"}]) == []  # fmt: skip
    assert p(aufgaben=[{"art": "kostenvoranschlag", "text": "Kostenvoranschlag Krone"}], **auf("Krone 47", "")) == [
        ("47", krone, False)]  # fmt: skip
    beispiel = json.loads((vorschlaege_beispiel()).read_text(encoding="utf-8"))
    assert p(**beispiel) == [("47", krone, False), ("47", ["K1", "K2", "KM"], True)]


def vorschlaege_beispiel() -> Any:
    from ordi.app import BEISPIELE

    return BEISPIELE / "rollenspiel-03.modellantwort.json"
