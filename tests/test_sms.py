"""Terminerinnerung: nie doppelt, nie falsch, nie ohne Einwilligung. Verschickt wird hier nichts."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from ordi import basis, sms
from ordi.cli import TEST_ADMIN
from ordi.patienten import Verzeichnis
from tests.conftest import Ordi
from tests.test_fehler import alles, sammler

E = {**basis.STANDARD, "telefon": "01 000 00 00"}
MOBIL = "0664 000 00 01"


def wien(tag: int, zeit: str) -> datetime:
    return datetime.fromisoformat(f"2027-01-{tag:02}T{zeit}:00+01:00")


class Dienst:
    """Merkt sich, was hinausginge."""

    def __init__(self, o: Ordi) -> None:
        self.o, self.k, self.v = o, o.k.zweitverbindung(), Verzeichnis()
        self.gesendet: list[tuple[str, str]] = []
        self.antwort = sms.Ergebnis("gesendet", code=2000)

    def __call__(self, token: str, nummer: str, text: str, absender: str, id_: str) -> sms.Ergebnis:
        self.gesendet.append((nummer, text))
        return self.antwort

    def um(self, tag: int, zeit: str) -> int:
        self.o.uhr.t = wien(tag, zeit).astimezone(UTC)
        return sms.durchlauf(self.k, self.v, self)

    def status(self) -> list[str]:
        return [r[0] for r in self.k.conn.execute("SELECT status FROM ordi_sms ORDER BY id")]


@pytest.fixture
def d(o: Ordi) -> Dienst:
    """Montag, 11.1.2027, 7 Uhr. Eingeschaltet, Muster Anna hat Mobilnummer und Einwilligung."""
    o.ruf("PUT", "/einstellungen", {"telefon": E["telefon"], "sms": True}, g=o.admin)
    stamm(o, mobil=MOBIL, sms_einwilligung="2027-01-02")
    return Dienst(o)


def stamm(o: Ordi, name: str = "muster", **daten: str) -> None:
    pid = o.pid(name)
    o.ruf("PUT", f"/patienten/{pid}", {"stand": o.akte(pid)["patient"]["stand"], "daten": daten})


def termin(o: Ordi, tag: int, von: str, tid: str = "", name: str = "muster", **rest: Any) -> str:
    t = {"datum": f"2027-01-{tag:02}", "von": von, "bis": von[:3] + "59", "raum_id": "R1",
         "patient_id": o.pid(name), "art_id": "behandlung", "notiz": "GEHEIM", "trotzdem": True, **rest}  # fmt: skip
    return str(o.ruf("PUT" if tid else "POST", f"/termine/{tid}" if tid else "/termine", t)["id"])


def lage(o: Ordi, tid: str) -> Any:
    o.arzt.anmelden_pin("DR-A", "482916")
    alle = o.ruf("GET", "/termine?von=2027-01-11&bis=2027-01-31")
    return next(t["sms"] and t["sms"]["status"] for t in alle if t["id"] == tid)


# ── Rechnen ──────────────────────────────────────────────────────────────
@pytest.mark.parametrize(("termin_", "erwartet"), [
    ((14, "14:00"), (13, "12:00")),
    ((14, "10:00"), (13, "08:00")),
    ((14, "09:45"), (12, "19:00")),  # 7:45 wäre zu früh am Tag, also am Abend davor
    ((14, "07:00"), (12, "19:00")),
    ((14, "22:00"), (13, "19:00")),
])  # fmt: skip
def test_zeitpunkt(termin_: tuple[int, str], erwartet: tuple[int, str]) -> None:
    t = sms.faellig(wien(*termin_), E)
    assert t == wien(*erwartet)
    assert wien(*termin_) - t >= timedelta(hours=26)


def test_zeitumstellung() -> None:
    # In der Nacht auf den 28.3.2027 fehlt eine Stunde: 26 echte Stunden vorher
    assert sms.faellig(datetime(2027, 3, 28, 13, 0, tzinfo=UTC), E) == datetime(
        2027, 3, 27, 11, 0, tzinfo=UTC
    )


@pytest.mark.parametrize(("roh", "erwartet"), [
    ("0664 / 000 00 01", "436640000001"), ("+43 (0)664 0000001", "436640000001"), ("0043-676-0000001", "436760000001"),
    ("+49 151 00000001", "4915100000001"), ("01 000 00 00", None), ("0664 0000001 (Tochter)", None),
    ("664 0000001", None), ("0664 0000001 0676 0000001", None), ("", None),
])  # fmt: skip
def test_nummer(roh: str, erwartet: str | None) -> None:
    assert sms.nummer_aus(roh) == erwartet


def test_text_ist_eine_sms_ohne_person_und_behandlung() -> None:
    t = sms.text(E, wien(14, "09:05"))
    assert t == ("Erinnerung: Ihr Termin ist am Do, 14.01.2027 um 09:05 Uhr. Bei Verhinderung bitte anrufen:"
                 " 01 000 00 00. Ordination Heidler")  # fmt: skip
    assert len(t) <= 160 and set(t) <= sms._GSM


# ── Ablauf ───────────────────────────────────────────────────────────────
def test_genau_eine_sms_26_stunden_vorher(o: Ordi, d: Dienst) -> None:
    tid = termin(o, 14, "14:00")
    assert d.um(11, "07:05") == 0 and lage(o, tid) == "geplant"
    assert d.um(13, "11:59") == 0
    assert d.um(13, "12:00") == 1
    assert d.um(13, "12:01") == 0 and d.um(14, "13:00") == 0
    ((nummer, text),) = d.gesendet
    assert nummer == "436640000001" and "Do, 14.01.2027 um 14:00" in text
    assert "Muster" not in text and "GEHEIM" not in text and "Behandlung" not in text
    assert lage(o, tid) == "gesendet"


def test_nur_mit_einwilligung_und_mobilnummer(o: Ordi, d: Dienst) -> None:
    ohne, festnetz = termin(o, 14, "14:00", name="beispiel"), termin(o, 14, "15:00", name="platzhalter")
    stamm(o, "beispiel", mobil=MOBIL)
    stamm(o, "platzhalter", telefon="01 000 00 00", sms_einwilligung="2027-01-02")
    widerruf = termin(o, 14, "16:00")
    d.um(11, "07:05")
    assert [lage(o, t) for t in (ohne, festnetz, widerruf)] == ["ohne_einwilligung", "ohne_nummer", "geplant"]
    stamm(o, sms_einwilligung="")
    assert d.um(13, "14:30") == 0 and not d.gesendet


def test_verschoben_abgesagt_und_kurzfristig(o: Ordi, d: Dienst) -> None:
    weg, verschoben = termin(o, 14, "14:00"), termin(o, 15, "14:00")
    d.um(11, "07:05")
    o.arzt.post(f"/termine/{weg}/stornieren")
    termin(o, 20, "11:00", tid=verschoben)
    o.uhr.t = wien(13, "13:00").astimezone(UTC)
    o.arzt.anmelden_pin("DR-A", "482916")
    kurz = termin(o, 14, "12:00")
    assert d.um(13, "13:01") == 0 and d.um(14, "12:30") == 0
    assert lage(o, kurz) is None  # vorbei
    assert d.um(19, "09:00") == 1 and "20.01.2027 um 11:00" in d.gesendet[0][1]


def test_nach_dem_versand_verschoben_gibt_neue_erinnerung(o: Ordi, d: Dienst) -> None:
    tid = termin(o, 14, "14:00")
    d.um(11, "07:05")
    assert d.um(13, "12:00") == 1
    o.arzt.anmelden_pin("DR-A", "482916")
    termin(o, 18, "14:00", tid=tid)
    assert lage(o, tid) == "geplant"
    d.um(13, "12:30")
    termin(o, 14, "14:00", tid=tid)  # doch wieder der alte: keine zweite SMS
    assert d.um(14, "09:00") == 0 and d.um(17, "12:00") == 0 and len(d.gesendet) == 1


def test_zwei_termine_am_selben_tag_eine_sms(o: Ordi, d: Dienst) -> None:
    termin(o, 14, "14:00")
    zweiter = termin(o, 14, "15:00")
    d.um(11, "07:05")
    assert lage(o, zweiter) == "weiterer"
    assert d.um(13, "14:00") == 1 and "14:00" in d.gesendet[0][1]


def test_server_war_aus(o: Ordi, d: Dienst) -> None:
    spaet, zu_spaet = termin(o, 15, "14:00"), termin(o, 15, "09:00", name="beispiel")
    stamm(o, "beispiel", mobil=MOBIL, sms_einwilligung="2027-01-02")
    d.um(11, "07:05")
    assert d.um(15, "07:00") == 0  # vor der Sendezeit
    assert d.um(15, "08:00") == 1
    assert (lage(o, spaet), lage(o, zu_spaet)) == ("gesendet", "verpasst")


def test_einschalten_schickt_keinen_schwall(o: Ordi, d: Dienst) -> None:
    termin(o, 12, "08:00")
    spaeter = termin(o, 14, "14:00")
    d.um(11, "07:05")
    assert d.status() == ["geplant"]
    o.ruf("PUT", "/einstellungen", {"sms": False}, g=o.admin)
    assert d.um(13, "12:30") == 0 and d.status() == [] and lage(o, spaeter) is None
    o.admin.anmelden_pin(*TEST_ADMIN)
    o.ruf("PUT", "/einstellungen", {"sms": True}, g=o.admin)
    assert d.um(13, "12:40") == 0 and lage(o, spaeter) == "zu_kurz"


def test_wiederholen_nur_wenn_sicher_nicht_gesendet(o: Ordi, d: Dienst) -> None:
    tid = termin(o, 14, "14:00")
    d.um(11, "07:05")
    d.antwort = sms.Ergebnis("spaeter", "sms_nicht_erreichbar")
    d.um(13, "12:00")
    d.um(13, "12:03")
    assert len(d.gesendet) == 1 and d.status() == ["geplant"]
    d.antwort = sms.Ergebnis("unklar", "sms_unklar")
    d.um(13, "12:05")
    d.um(13, "18:00")
    assert len(d.gesendet) == 2 and lage(o, tid) == "unklar"


def test_absturz_mitten_im_versand(o: Ordi, d: Dienst) -> None:
    termin(o, 14, "14:00")
    d.um(11, "07:05")
    d.k.conn.execute("UPDATE ordi_sms SET status = 'sendet'")
    assert d.um(13, "12:00") == 0 and d.status() == ["unklar"]


def test_fehler_landen_in_der_liste_ohne_nummer(o: Ordi, d: Dienst) -> None:
    from ordi import fehler

    f = fehler.Protokollfaenger(sammler(o))
    sms.log.addHandler(f)
    try:
        termin(o, 14, "14:00")
        d.um(11, "07:05")
        d.antwort = sms.Ergebnis("fehler", "sms_abgelehnt", 4002)
        d.um(13, "12:00")
    finally:
        sms.log.removeHandler(f)
    sammler(o).warte()
    o.admin.anmelden_pin(*TEST_ADMIN)
    (eintrag,) = alles(o)
    assert (eintrag["nummer"], eintrag["typ"]) == ("OH-4105", "4002")
    assert "664" not in json.dumps(eintrag)


# ── websms ───────────────────────────────────────────────────────────────
def ruf(antwort: Callable[[httpx.Request], httpx.Response], absender: str = "") -> sms.Ergebnis:
    return sms.websms("tok-12345", "436640000001", "Hällo", absender, "ID1", httpx.MockTransport(antwort))


def test_websms_anfrage() -> None:
    anfragen: list[httpx.Request] = []

    def ok(r: httpx.Request) -> httpx.Response:
        anfragen.append(r)
        return httpx.Response(200, json={"statusCode": 2000, "statusMessage": "OK"})

    assert ruf(ok, "Heidler").status == "gesendet"
    (r,) = anfragen
    assert str(r.url) == sms.ADRESSE and r.headers["Authorization"] == "Bearer tok-12345"
    assert json.loads(r.content) == {
        "recipientAddressList": ["436640000001"], "messageContent": "Hällo", "clientMessageId": "ID1",
        "senderAddress": "Heidler", "senderAddressType": "alphanumeric",
    }  # fmt: skip


@pytest.mark.parametrize(("http", "inhalt", "status", "fehler_"), [
    (200, {"statusCode": 2001}, "gesendet", ""),
    (401, {"statusCode": 4001}, "spaeter", "sms_zugang_abgelehnt"),
    (401, None, "spaeter", "sms_zugang_abgelehnt"),
    (200, {"statusCode": 4013}, "spaeter", "sms_nicht_erreichbar"),
    (200, {"statusCode": 4002}, "fehler", "sms_abgelehnt"),
    (500, {"statusCode": 5000}, "unklar", "sms_unklar"),
    (502, None, "unklar", "sms_unklar"),
    (200, None, "unklar", "sms_unklar"),
])  # fmt: skip
def test_websms_antworten(http: int, inhalt: Any, status: str, fehler_: str) -> None:
    r = ruf(lambda _: httpx.Response(http, json=inhalt) if inhalt else httpx.Response(http, text="<html>"))
    assert (r.status, r.fehler) == (status, fehler_)


@pytest.mark.parametrize(("exc", "status"), [(httpx.ConnectError, "spaeter"), (httpx.ReadTimeout, "unklar")])
def test_websms_netz(exc: type[httpx.TransportError], status: str) -> None:
    def wirf(_: httpx.Request) -> httpx.Response:
        raise exc("weg")

    assert ruf(wirf).status == status


# ── Verwaltung ───────────────────────────────────────────────────────────
def test_token_kommt_nie_heraus(o: Ordi, d: Dienst) -> None:
    o.ruf("PUT", "/sms/zugang", {"token": "geheim-token-1"}, 403)
    o.ruf("PUT", "/sms/zugang", {"token": "mit leer"}, 422, g=o.admin)
    assert o.ruf("PUT", "/sms/zugang", {"token": "geheim-token-1"}, g=o.admin)["zugang"] is True
    for g, pfad in ((o.admin, "/sms"), (o.admin, "/start"), (o.arzt, "/start")):
        assert "geheim-token" not in json.dumps(o.ruf("GET", pfad, g=g))
    assert b"geheim-token" not in b"".join(p.read_bytes() for p in o.k.daten.glob("chairside.db*"))
    assert sms._token(d.k) == "geheim-token-1"


def test_test_sms(o: Ordi, d: Dienst) -> None:
    o.ruf("POST", "/sms/test", {"nummer": "01 000 00 00"}, 422, g=o.admin)
    o.ruf("POST", "/sms/test", {"nummer": MOBIL}, g=o.admin)
    d.antwort = sms.Ergebnis("spaeter", "sms_zugang_abgelehnt", 4001)
    d.um(11, "07:01")  # auch außerhalb der Sendezeit, und nur ein Versuch
    d.um(11, "09:00")
    assert len(d.gesendet) == 1 and d.gesendet[0][1].startswith("Test: ")
    o.admin.anmelden_pin(*TEST_ADMIN)
    t = o.ruf("GET", "/sms", g=o.admin)["test"]
    assert t["status"] == "fehler" and t["meldung"].startswith("OH-4103")
    assert d.k.conn.execute("SELECT nummer_enc FROM ordi_sms").fetchone()[0] is None


@pytest.mark.parametrize("falsch", [
    {"sms_text": "Termin {datum}"}, {"sms_text": "{datum} {uhrzeit} {name}"}, {"sms_text": "{datum} {uhrzeit} 🦷"},
    {"sms_text": "{datum} {uhrzeit}" + "x" * 300}, {"telefon": ""}, {"sms_absender": "Zahnärzte"},
    {"sms_stunden": 3}, {"sms_von": "19:00"}, {"sms_bis": "abends"}, {"sms_bis": "24:00"},
])  # fmt: skip
def test_einstellungen(o: Ordi, d: Dienst, falsch: dict[str, Any]) -> None:
    o.ruf("PUT", "/einstellungen", falsch, 422, g=o.admin)


def test_ohne_zugang_nicht_einschalten(o: Ordi) -> None:
    from chairside.fehler import Problem

    with pytest.raises(Problem) as p:
        sms.pruefe_einstellungen(o.k, {**E, "sms": True}, simuliert=False)
    assert p.value.code == "sms_zugang_fehlt"
