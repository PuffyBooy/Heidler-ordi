"""Übernahme aus Softdent. Alle Personen und Einträge sind erfunden."""

from __future__ import annotations

import io
import json
from datetime import datetime
from typing import Any

import pytest
from openpyxl import Workbook

from chairside import audit
from ordi import umstieg
from tests.conftest import Ordi

PATIENTEN = "PatNr;Zuname;Vorname;Geb.Datum;Straße;Allergie\n500;Größer;Eva;1.2.1970;Weg 1;\n501;Erfunden;Emil;31.12.60;;Platzhalter\n"
KARTEI = (
    "PatNr;Name;Datum;Zahn;Fläche;Code;Behandlung;Honorar;Behandler\n"
    "500;Größer Eva;05.03.2024;36;MO;K2;Füllung alt;1.120,50;DR-A\n"
    "500;Größer Eva;05.03.2024;;;XY9;Sonderleistung;10,00;NN\n"
    "500;Größer Eva;05.03.2024;;;;Freier Text;;DR-A\n"
    "501;Erfunden Emil;06.03.2024;14,15;;E;Extraktion;;DR-A\n"
)
TERMINE = (
    "PatNr;Datum;Von;Bis;Raum;Terminart;Bemerkung\n"
    "500;12.01.2027;09:00;09:30;Raum 1;Kontrolle;\n"
    "501;13.01.2027;10:00;;Raum 9;Mundhygiene;bitte anrufen\n"
    ";13.01.2027;12:00;13:00;Raum 1;;Mittagspause\n"
)


def lade(o: Ordi, dateien: dict[str, str | bytes], probe: bool = False, wahl: Any = None, status: int = 200) -> Any:  # fmt: skip
    f = [
        ("dateien", (n, x.encode("cp1252", "replace") if isinstance(x, str) else x))
        for n, x in dateien.items()
    ]
    daten = {"probe": str(probe).lower(), "wahl": json.dumps(wahl or {})}
    r = o.c.post("/api/ordi/umstieg/dateien", files=f, data=daten, headers=o.admin._kopf())
    assert r.status_code == status, r.text
    return {x["datei"]: x for x in r.json()["dateien"]} if status == 200 else r.json()


ALLES: dict[str, str | bytes] = {"t.csv": TERMINE, "k.csv": KARTEI, "p.csv": PATIENTEN}


def test_alles_auf_einmal_probe_stimmt_mit_uebernahme(o: Ordi) -> None:
    vorher = list(o.k.conn.iterdump())
    probe = lade(o, ALLES, probe=True)
    assert list(o.k.conn.iterdump()) == vorher  # die Probe schreibt wirklich nichts
    echt = lade(o, ALLES)
    assert probe == echt
    assert [(x["art"], x["neu"], x["fehler_anzahl"]) for x in echt.values()] == [
        ("patient", 2, 0),
        ("kartei", 4, 0),
        ("termin", 3, 0),
    ]
    akte = o.akte(o.pid("größer"))
    assert akte["patient"]["nr"] == 500 and akte["patient"]["geburtsdatum"] == "1970-02-01"
    k2, xy, text = akte["kartei"]
    assert (k2["art"], k2["zahn"], k2["flaechen"], k2["betrag_cent"], k2["behandler"]) == ("leistung", "36", "MO", 112050, "DR-A")  # fmt: skip
    assert xy["art"] == "text" and "XY9" in xy["text"] and "Sonderleistung" in xy["text"] and "10,00" in xy["text"]  # fmt: skip
    assert "NN" in xy["begruendung"] and text["text"] == "Freier Text"
    emil = o.akte(o.pid("erfunden"))
    assert emil["kartei"][0]["text"] == "Zahn 14,15 · E · Extraktion"
    # zweistelliges Geburtsjahr wird nicht geraten
    assert emil["patient"]["geburtsdatum"] == "" and "31.12.60" in emil["patient"]["notiz"]
    assert emil["termine"][0]["bis"] == "11:00"  # übliche Dauer der Mundhygiene
    assert "Raum 9" in [r["name"] for r in o.ruf("GET", "/start")["raeume"]]
    assert audit.pruefe_kette(o.k.conn) == []


def test_altes_ist_nicht_noch_einmal_verrechenbar(o: Ordi) -> None:
    lade(o, ALLES)
    pid = o.pid("größer")
    k2 = o.akte(pid)["kartei"][0]
    nid = o.ruf("PUT", f"/kartei/{k2['id']}", {"text": "Platzhalter"})["id"]
    for kid in (nid,):
        assert o.ruf("POST", f"/patienten/{pid}/rechnungen", {"kartei_ids": [kid]}, 409)["code"] == "aus_softdent"  # fmt: skip


def test_wiederholen_bringt_nur_unterschiede(o: Ordi) -> None:
    lade(o, ALLES)
    nochmal = lade(o, ALLES)
    assert all(x["neu"] == x["geaendert"] == x["entfallen"] == 0 for x in nochmal.values())
    # hier geändert: bleibt. Nur in Softdent geändert: kommt mit
    p = o.akte(o.pid("erfunden"))["patient"]
    o.ruf("PUT", f"/patienten/{p['id']}", {"stand": p["stand"], "daten": {"ort": "Hier"}})
    neu = lade(o, {
        "p.csv": PATIENTEN.replace("Weg 1", "Weg 2").replace("Platzhalter", "Anderes"),
        "k.csv": KARTEI.replace("1.120,50", "99,00"),
        "t.csv": TERMINE.replace("500;12.01.2027;09:00;09:30", "500;12.01.2027;14:00;14:30"),
    })  # fmt: skip
    assert (neu["p.csv"]["geaendert"], neu["p.csv"]["hinweise"][0][:10]) == (1, "1 Personen")
    assert o.akte(p["id"])["patient"]["allergien"] == "Platzhalter"
    eva = o.akte(o.pid("größer"))
    assert eva["patient"]["strasse"] == "Weg 2"
    assert (neu["k.csv"]["neu"], neu["k.csv"]["entfallen"], len(eva["kartei"])) == (1, 1, 3)
    assert 9900 in [z["betrag_cent"] for z in eva["kartei"]]


def test_verschobener_termin(o: Ordi) -> None:
    lade(o, {"p.csv": PATIENTEN, "t.csv": TERMINE})
    # 12.1. 9 Uhr liegt am Rand; ein früherer Termin im selben Raum spannt den Zeitraum auf
    frueher = TERMINE + "501;11.01.2027;16:00;16:30;Raum 1;Kontrolle;\n"
    lade(o, {"t.csv": frueher})
    neu = lade(o, {"t.csv": frueher.replace("500;12.01.2027;09:00;09:30", "500;12.01.2027;14:00;14:30")})
    assert (neu["t.csv"]["neu"], neu["t.csv"]["entfallen"]) == (1, 1)
    assert [t["von"] for t in o.akte(o.pid("größer"))["termine"]] == ["14:00"]


def test_fehlerhafte_liste_storniert_nichts(o: Ordi) -> None:
    lade(o, {"p.csv": PATIENTEN, "k.csv": KARTEI})
    r = lade(o, {"k.csv": KARTEI.replace("Freier Text", "Geändert") + "999;X;05.03.2024;;;;Y;;\n"})["k.csv"]
    assert (r["neu"], r["entfallen"], r["fehler"]) == (1, 0, ["Zeile 6: Patientennummer 999 wurde noch nicht übernommen"])  # fmt: skip


def test_gleiche_nummer_andere_person(o: Ordi) -> None:
    """Nummer 1 ist hier „Muster Anna“. Die Nummer 1 aus Softdent darf nie in ihrer Akte landen."""
    lade(o, {"k.csv": "PatNr;Datum;Text\n1;05.03.2024;Fremd\n"})
    r = lade(o, {
        "p.csv": "PatNr;Nachname;Vorname\n1;Anders;Alex\n7;Neu;Nina\n",
        "k.csv": "PatNr;Datum;Behandlung\n1;05.03.2024;Eintrag Anders\n",
    })  # fmt: skip
    assert "Nummer 1 ist hier schon" in r["p.csv"]["hinweise"][0]
    assert "Eintrag Anders" not in [z["text"] for z in o.akte(o.pid("muster"))["kartei"]]
    anders = o.akte(o.pid("anders"))
    assert anders["patient"]["nr"] == 8 and "Nummer in Softdent: 1" in anders["patient"]["notiz"]
    assert [z["text"] for z in anders["kartei"]] == ["Eintrag Anders"]
    falsch = lade(o, {"k.csv": "PatNr;Name;Datum;Behandlung\n7;Anders Alex;05.03.2024;X\n"})["k.csv"]
    assert falsch["fehler"] == ["Zeile 2: Nummer und Name gehören nicht zur selben Person"]


def test_hier_schon_angelegte_person_wird_verknuepft(o: Ordi) -> None:
    pid = o.pid()
    lade(o, {
        "p.csv": "PatNr;Nachname;Vorname;Geburtsdatum\n77;Muster;Anna;01.10.1960\n",
        "k.csv": "PatNr;Datum;Behandlung\n77;05.03.2024;Alt\n",
    })  # fmt: skip
    assert len(o.ruf("GET", "/patienten?suche=muster anna")) == 1
    assert "Alt" in [z["text"] for z in o.akte(pid)["kartei"]]


def test_excel_katalog_macht_aus_text_leistungen(o: Ordi) -> None:
    lade(o, {"p.csv": PATIENTEN, "k.csv": KARTEI})
    m = Workbook()
    b = m.active
    assert b is not None
    for z in (["Leistungsliste"], [], ["Kürzel", "Bezeichnung", "Honorar", "Abrechnung"], ["XY9", "Sonder", 12.5, "Privat"],
              ["K2", "Füllung zwei", 145, "Privat"], [None, None, datetime(2027, 1, 1)]):  # fmt: skip
        b.append(z)
    datei = io.BytesIO()
    m.save(datei)
    r = lade(o, {"Leistungen.xlsx": datei.getvalue(), "k.csv": KARTEI})
    assert (r["Leistungen.xlsx"]["art"], r["Leistungen.xlsx"]["neu"], r["Leistungen.xlsx"]["geaendert"]) == ("leistung", 1, 1)  # fmt: skip
    k = {x["code"]: x for x in o.ruf("GET", "/start")["katalog"]}
    assert (k["XY9"]["preis_cent"], k["K2"]["preis_cent"], k["K2"]["symbol"]) == (1250, 14500, "komposit")
    assert r["k.csv"]["geaendert"] == 1
    xy = next(z for z in o.akte(o.pid("größer"))["kartei"] if z["code"] == "XY9")
    assert (xy["art"], xy["betrag_cent"]) == ("leistung", 1000)


def test_unbekannte_spalten_von_hand_zuordnen(o: Ordi) -> None:
    f: dict[str, str | bytes] = {"x.csv": "A1;B1;C1\n9;Fremd;Fritz\n"}
    assert lade(o, f, probe=True)["x.csv"]["art"] is None
    lade(o, f, status=422)
    wahl = {"x.csv": {"art": "patient", "zuordnung": {"nr": 0, "nachname": 1, "vorname": 2}}}
    assert lade(o, f, wahl=wahl)["x.csv"]["neu"] == 1
    assert o.ruf("GET", "/patienten?suche=9")[0]["vorname"] == "Fritz"
    lade(o, {"x.csv": b"\x00\x01\x02"}, status=422)


def test_dokumente_nur_bei_sicherer_zuordnung(o: Ordi) -> None:
    lade(o, {"p.csv": PATIENTEN + "2024;Jahr;Jana;;;\n"})
    pfade = [
        "Bilder/500_Größer_Eva/opg.png",
        "Bilder/2024/foto.png",
        "Bilder/500/brief.pdf",
        "501 Größer.pdf",
    ]

    def pruefe(nummer: bool) -> list[int | None]:
        r = o.ruf("POST", "/umstieg/dokumente/pruefen", {"pfade": pfade, "ordner_ist_nummer": nummer}, g=o.admin)  # fmt: skip
        return [x and x["nr"] for x in r]

    assert pruefe(False) == [500, None, None, None]
    assert pruefe(True) == [500, 2024, 500, None]
    pid = o.pid("größer")

    def ablegen() -> Any:
        return o.c.post("/api/ordi/umstieg/dokumente", files={"datei": ("opg.png", b"\x89PNGx", "image/png")}, headers=o.admin._kopf(),
                        data={"patient_id": pid, "pfad": "Röntgen/500_Größer/opg.png", "datum": "2020-05-01"}).json()["neu"]  # fmt: skip

    assert ablegen() is True and ablegen() is False
    d = o.akte(pid)["dokumente"]
    assert [(x["name"], x["datum"], x["kategorie"]) for x in d] == [("opg.png", "2020-05-01", "Röntgen")]


def test_nur_admin(o: Ordi) -> None:
    o.ruf("GET", "/umstieg", status=403)
    s = o.ruf("GET", "/umstieg", g=o.admin)
    assert s["patient"] == 0 and s["aerzte"] == 1
    r = o.c.post("/api/ordi/umstieg/dateien", files={"dateien": ("p.csv", b"x")}, headers=o.arzt._kopf())
    assert r.status_code == 403


@pytest.mark.parametrize(
    ("text", "cent"),
    [("1.234,50", 123450), ("1234.5", 123450), ("1,234.50", 123450), ("€ 12", 1200), ("1.200", 120000), ("", None)],
)  # fmt: skip
def test_betrag(text: str, cent: int | None) -> None:
    assert umstieg.lies_cent(text) == cent


def test_datum() -> None:
    assert umstieg.lies_datum("5.3.24", 2027) == "2024-03-05" and umstieg.lies_datum("5.3.98", 2027) == "1998-03-05"  # fmt: skip
    assert umstieg.lies_datum("05.03.1924 00:00:00") == "1924-03-05"
    with pytest.raises(ValueError):
        umstieg.lies_datum("5.3.24")
