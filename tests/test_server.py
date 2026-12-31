from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path

from chairside import audit
from ordi import patienten
from ordi.cli import TEST_ADMIN, sichern
from tests.conftest import Ordi


def test_ohne_anmeldung_nichts(o: Ordi) -> None:
    for r in o.c.app.routes:  # type: ignore[attr-defined]
        pfad = getattr(r, "path", "")
        if not pfad.startswith("/api/ordi/") or pfad == "/api/ordi/lebt":
            continue
        for m in r.methods:
            a = o.c.request(m, pfad.replace("{", "").replace("}", ""), json={})
            assert a.status_code in (401, 422), (m, pfad, a.status_code)
            assert "Muster" not in a.text


def test_patient_suche_und_stand(o: Ordi) -> None:
    for w in ("muster", "ANNA", "mus ann", "1", "01.10.1960", "01.10"):
        assert [p["nachname"] for p in o.ruf("GET", "/patienten", params={"suche": w})][:1] == ["Muster"], w
    p = o.akte(o.pid())["patient"]
    neu = o.ruf("PUT", f"/patienten/{p['id']}", {"stand": p["stand"], "daten": {"ort": "Neuort"}})
    assert neu["ort"] == "Neuort" and neu["vorname"] == "Anna"
    o.ruf("PUT", f"/patienten/{p['id']}", {"stand": p["stand"], "daten": {"ort": "X"}}, 409)


def test_jeder_medizinische_hinweis_wird_markiert(o: Ordi) -> None:
    pid = o.ruf("POST", "/patienten", {"nachname": "Hinweis"})["id"]
    o.ruf("POST", "/termine", {"datum": "2027-01-11", "von": "15:00", "bis": "15:30", "raum_id": "R1",
                               "patient_id": pid, "art_id": "kontrolle"})  # fmt: skip
    leer = {"warnhinweis": "", "allergien": "", "erkrankungen": "", "medikamente": ""}
    for daten in (leer, *({**leer, f: "Platzhalter"} for f in leer)):
        stand = o.akte(pid)["patient"]["stand"]
        o.ruf("PUT", f"/patienten/{pid}", {"stand": stand, "daten": daten})
        erwartet = any(daten.values())
        assert o.ruf("GET", "/patienten", params={"suche": "hinweis"})[0]["warnhinweis"] is erwartet, daten
        tage = o.ruf("GET", "/termine", params={"von": "2027-01-11", "bis": "2027-01-11"})
        assert [t["patient"]["warnhinweis"] for t in tage if t["patient"] and t["patient"]["id"] == pid] == [
            erwartet
        ]


def test_svnr() -> None:
    assert patienten.svnr_gueltig("1237 010180")
    assert not patienten.svnr_gueltig("1238 010180")


def test_kartei_korrektur_bleibt_nachvollziehbar(o: Ordi) -> None:
    pid = o.pid()
    a, b = o.ruf("POST", f"/patienten/{pid}/kartei", {"zeilen": [
        {"code": "K2", "zahn": "36", "flaechen": "mo"}, {"art": "text", "text": "Platzhalter A"}]})["ids"]  # fmt: skip
    o.ruf("PUT", f"/kartei/{a}", {"flaechen": "MOD"})
    o.ruf("DELETE", f"/kartei/{b}")
    jetzt = [z for z in o.akte(pid)["kartei"] if z["datum"] == "2027-01-11"]
    assert [(z["zahn"], z["flaechen"], z["betrag_cent"]) for z in jetzt] == [("36", "MOD", 5000)]
    alle = [z for z in o.ruf("GET", f"/patienten/{pid}/kartei?historie=true") if z["datum"] == "2027-01-11"]
    assert len(alle) == 3
    o.ruf("PUT", f"/kartei/{a}", {"flaechen": "O"}, 409)
    for falsch in (
        {"code": "K2", "zahn": "36"},
        {"code": "K2", "zahn": "39", "flaechen": "O"},
        {"code": "gibtsnicht"},
    ):
        o.ruf("POST", f"/patienten/{pid}/kartei", {"zeilen": [falsch]}, 422)


def test_plan_rechnung_zahlung_storno(o: Ordi) -> None:
    pid = o.pid()
    plan = o.akte(pid)["plaene"][0]
    kids = [o.ruf("POST", f"/planpositionen/{x['id']}/kartei")["id"] for x in plan["positionen"]]
    o.ruf("POST", f"/planpositionen/{plan['positionen'][0]['id']}/kartei", status=409)
    rid = o.ruf("POST", f"/patienten/{pid}/rechnungen", {"kartei_ids": kids})["id"]
    o.ruf("POST", f"/patienten/{pid}/rechnungen", {"kartei_ids": kids}, 409)
    o.ruf("DELETE", f"/kartei/{kids[0]}", status=409)
    summe = plan["summe_cent"]
    assert o.akte(pid)["konto"]["saldo_cent"] == -summe
    z = {"rechnung_id": rid, "art": "bankomat", "betrag_cent": summe}
    o.ruf("POST", f"/patienten/{pid}/zahlungen", {**z, "betrag_cent": summe + 1}, 422)
    zid = o.ruf("POST", f"/patienten/{pid}/zahlungen", z)["id"]
    assert o.akte(pid)["konto"]["saldo_cent"] == 0
    o.ruf("POST", f"/rechnungen/{rid}/storno", status=409)
    o.ruf("POST", f"/zahlungen/{zid}/storno")
    assert "Honorarnote 2027-0001" in o.ruf("GET", f"/rechnungen/{rid}/druck").text
    sid = o.ruf("POST", f"/rechnungen/{rid}/storno")["id"]
    assert "Storno 2027-0002" in o.ruf("GET", f"/rechnungen/{sid}/druck").text
    konto = o.akte(pid)["konto"]
    assert konto["saldo_cent"] == 0 and {r["status"] for r in konto["rechnungen"]} == {"Storno", "storniert"}
    o.ruf("DELETE", f"/kartei/{kids[0]}")
    assert "Heilkostenplan" in o.ruf("GET", f"/patienten/{pid}/plaene/{plan['id']}/druck").text


def test_kasse_nicht_auf_honorarnote_und_mahnen(o: Ordi) -> None:
    pid = o.pid()
    kasse, privat = o.ruf(
        "POST", f"/patienten/{pid}/kartei", {"zeilen": [{"code": "Zst"}, {"code": "MHyg"}]}
    )["ids"]
    o.ruf("POST", f"/patienten/{pid}/rechnungen", {"kartei_ids": [kasse]}, 422)
    rid = o.ruf("POST", f"/patienten/{pid}/rechnungen", {"kartei_ids": [privat]})["id"]
    o.ruf("POST", f"/rechnungen/{rid}/mahnen", status=409)
    o.uhr.t += timedelta(days=15)
    o.arzt.anmelden_pin("DR-A", "482916")
    assert o.ruf("POST", f"/rechnungen/{rid}/mahnen")["mahnstufe"] == 1
    assert [p["patient"]["nachname"] for p in o.ruf("GET", "/offene-posten")] == ["Muster"]


def test_kalender(o: Ordi) -> None:
    alle = o.ruf("GET", "/termine?von=2027-01-11&bis=2027-01-17")
    assert [(t["von"], t["patient"]["name"]) for t in alle][0] == ("08:00", "Muster Anna")
    t = {
        "datum": "2027-01-11",
        "von": "08:30",
        "bis": "09:00",
        "raum_id": "R1",
        "patient_id": o.pid("beispiel"),
    }
    assert o.ruf("POST", "/termine", t, 409)["code"] == "ueberschneidung"
    tid = o.ruf("POST", "/termine", {**t, "trotzdem": True})["id"]
    o.ruf("PUT", f"/termine/{tid}", {**t, "von": "11:30", "bis": "12:00"})
    o.ruf("POST", f"/termine/{tid}/stand", {"stand": "wartet"})
    neu = next(x for x in o.ruf("GET", "/termine?von=2027-01-11&bis=2027-01-11") if x["id"] == tid)
    assert neu["von"] == "11:30" and neu["stand"] == "wartet" and neu["angekommen_am"]
    frei = o.ruf("GET", "/freie-termine?dauer=60&raum_id=R1")
    assert (frei[0]["datum"], frei[0]["von"], frei[1]["von"]) == ("2027-01-11", "07:00", "08:45")


def test_paro_dokument(o: Ordi, tmp_path: Path) -> None:
    pid = o.pid()
    o.ruf(
        "PUT",
        f"/patienten/{pid}/paro",
        {"zaehne": {"16": {"st": [3, 2, 5, 3, 2, 6], "blut": [0, 0, 1, 0, 0, 1], "lock": 1}}},
    )
    assert o.akte(pid)["paro"][0]["zaehne"]["16"]["lock"] == 1
    did = o.c.post(f"/api/ordi/patienten/{pid}/dokumente", files={"datei": ("Röntgen.png", b"\x89PNG\r\n\x1a\nabc", "image/png")},
                   data={"kategorie": "Röntgen"}, headers=o.arzt._kopf()).json()["id"]  # fmt: skip
    r = o.ruf("GET", f"/dokumente/{did}")
    assert r.content.endswith(b"abc")
    assert not any(b"PNG" in p.read_bytes() for p in (o.k.daten / "dokumente").rglob("*") if p.is_file())
    ziel = sichern(o.k, tmp_path / "sicherung", 2)
    assert (ziel / "chairside.db").exists() and any((ziel / "dokumente").rglob("*"))


def test_chairside_bis_in_die_kartei(o: Ordi) -> None:
    """Gespräch → Entwurf → Freigabe → Kartei und Leistungen, danach ist die Aufnahme gelöscht."""
    pid = o.pid()
    t = o.akte(pid)["termine"][0]
    o.arzt.post(f"/patienten/{pid}/einwilligungen", {"umfang": {"aufnahme": True}, "form": "papier_scan"})
    bid = o.ruf("POST", "/test/beispiel", {"termin_id": t["id"]})["id"]
    o.worker.bis_leer()
    assert [b["id"] for b in o.ruf("GET", "/chairside")["offen"]] == [bid]
    for r in o.arzt.get(f"/behandlungen/{bid}/rueckfragen"):
        if not r["beantwortet"]:
            o.arzt.post(
                f"/behandlungen/{bid}/rueckfragen/{r['id']}/antwort", {"art": "bestaetigt"}, idempotent=True
            )
    o.arzt.freigeben(bid, pin="482916")
    neu = [z for z in o.akte(pid)["kartei"] if z["quelle"] == "chairside"]
    assert any(z["art"] == "text" for z in neu) and any(z["art"] == "leistung" for z in neu)
    assert o.k.conn.execute("SELECT status FROM behandlung WHERE id=?", (bid,)).fetchone()[0] in (
        "uebertragen",
        "abgeschlossen",
    )
    assert len(neu) == len([z for z in o.akte(pid)["kartei"] if z["quelle"] == "chairside"])
    assert audit.pruefe_kette(o.k.conn) == []


def test_rollen(o: Ordi) -> None:
    o.ruf("PUT", "/einstellungen", {"telefon": "1"}, 403)
    o.ruf("PUT", "/einstellungen", {"telefon": "0"}, g=o.admin)
    o.ruf("PUT", "/einstellungen", {"kalender_von": "25:00"}, 422, g=o.admin)
    o.ruf("GET", "/patienten", status=200, g=o.ass)


def test_server_zustand(o: Ordi) -> None:
    """Die Verwaltung sieht, ob die tägliche Sicherung wirklich läuft."""
    o.ruf("GET", "/server", status=403)
    assert o.ruf("GET", "/server", g=o.admin)["sicherung"] is None  # Testmodus, nicht eingerichtet
    ziel = o.k.daten.parent / "OrdiSicherung"
    # Windows PowerShell 5.1 schreibt UTF-8 mit BOM
    (o.k.daten.parent / "installation.json").write_text(json.dumps({"sicherung": str(ziel)}), "utf-8-sig")
    leer = o.ruf("GET", "/server", g=o.admin)["sicherung"]
    assert leer["zuletzt"] is None and not leer["aktuell"]
    ordner = sichern(o.k, ziel, 30)
    (ziel / "ordi-20990101-000000.unfertig").mkdir()
    s = o.ruf("GET", "/server", g=o.admin)
    assert s["sicherung"]["anzahl"] == 1 and s["sicherung"]["aktuell"] and s["datenbank_mb"] > 0
    assert s["sicherung"]["zuletzt"][:10].replace("-", "") == ordner.name[5:13]
    o.uhr.vor(days=2)
    o.admin.anmelden_pin(*TEST_ADMIN)
    assert not o.ruf("GET", "/server", g=o.admin)["sicherung"]["aktuell"]
