from __future__ import annotations

import ast
import csv
import errno
import logging
import re
import sqlite3
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from chairside.db import Transaktion
from chairside.extraktion.llm import LlmFehler
from chairside.fehler import Problem
from ordi import cli, fehler, patienten
from ordi.app import erzeuge_app
from scripts import fehlercodes_doku
from tests.conftest import Ordi

WURZEL = Path(__file__).resolve().parent.parent
GEHEIM = "Muster Anna 1237010180"


def sammler(o: Ordi) -> fehler.Sammler:
    s: fehler.Sammler = o.c.app.state.fehler  # type: ignore[attr-defined]
    return s


def alles(o: Ordi) -> list[dict[str, Any]]:
    erg: list[dict[str, Any]] = o.ruf("GET", "/fehler", g=o.admin)
    return erg


@pytest.fixture
def kaputt(o: Ordi, monkeypatch: pytest.MonkeyPatch) -> Callable[[BaseException], Any]:
    """Lässt die Patientensuche mit der gegebenen Ausnahme scheitern."""
    c = TestClient(o.c.app, base_url="https://testserver", raise_server_exceptions=False)

    def ruf(exc: BaseException) -> Any:
        def wirf(*_: Any) -> None:
            raise exc

        monkeypatch.setattr(patienten, "suchen", wirf)
        return c.get("/api/ordi/patienten", params={"suche": GEHEIM}, headers=o.arzt._kopf())

    return ruf


# ── Katalog ──────────────────────────────────────────────────────────────
def test_katalog_vollstaendig_und_eindeutig() -> None:
    with (WURZEL / "ordi/fehlercodes.csv").open(encoding="utf-8", newline="") as d:
        zeilen = list(csv.reader(d, delimiter=";"))[1:]
    assert all(len(z) == 5 and all(z) and z[2] in ("hinweis", "warnung", "fehler") for z in zeilen)
    nummern = [z[0] for z in zeilen]
    assert nummern == sorted(set(nummern)) and all(re.fullmatch(r"[1-9]\d{3}", n) for n in nummern)
    assert len({z[1] for z in zeilen}) == len(zeilen)


def test_jeder_code_im_programm_steht_im_katalog() -> None:
    gefunden = set()
    for datei in [*(WURZEL / "ordi").rglob("*.py"), *(WURZEL / "chairside").rglob("*.py")]:
        for n in ast.walk(ast.parse(datei.read_text(encoding="utf-8"))):
            if isinstance(n, ast.Call) and getattr(n.func, "id", "") == "Problem":
                c = n.args[1]
                assert isinstance(c, ast.Constant), f"{datei.name}:{n.lineno}: Code bitte als fester Text"
                gefunden.add(c.value)
    assert len(gefunden) > 90
    assert not gefunden - set(fehler.katalog())


def test_doku_ist_aktuell() -> None:
    assert (WURZEL / "docs/fehlercodes.md").read_text(encoding="utf-8") == fehlercodes_doku.text()


# ── Server ───────────────────────────────────────────────────────────────
def test_bedienfehler_haben_code_und_werden_nicht_gesammelt(o: Ordi) -> None:
    r = o.ruf("POST", f"/patienten/{o.pid()}/kartei", {"zeilen": [{"code": "K2", "zahn": "36"}]}, 422)
    assert (r["code"], r["nummer"]) == ("flaechen_fehlen", "OH-2104") and "vorfall" not in r
    assert alles(o) == []


def test_unerwarteter_fehler_ohne_patientendaten(
    o: Ordi, kaputt: Callable[[BaseException], Any], caplog: pytest.LogCaptureFixture
) -> None:
    r = kaputt(ValueError(GEHEIM))
    assert r.status_code == 500 and r.json()["nummer"] == "OH-9001"
    assert GEHEIM not in r.text
    f = alles(o)[0]
    assert (f["typ"], f["aufruf"], f["quelle"]) == ("ValueError", "GET /api/ordi/patienten", "server")
    assert f["ort"] == "ordi/app.py suche" and re.fullmatch(r"ordi/app\.py:\d+ suche", f["spur"][-1])
    assert f["vorfaelle"][0] == {"vorfall": r.json()["vorfall"], "zeitpunkt": f["zuletzt"], "platz": "DR-A"}
    roh = "\n".join(o.k.conn.iterdump()).split("ordi_fehler", 1)[1]
    assert not any(w in z for z in roh.splitlines() if "ordi_fehler" in z for w in GEHEIM.split())
    assert any(getattr(x, "vorfall", "") == r.json()["vorfall"] for x in caplog.records)


def test_gleiche_fehler_zaehlen_erledigen_wiederkehr(o: Ordi, kaputt: Callable[[BaseException], Any]) -> None:
    for _ in range(fehler.VORFAELLE_JE_FEHLER + 5):
        kaputt(KeyError("x"))
    kaputt(ZeroDivisionError())
    assert o.ruf("GET", "/start", g=o.admin)["offene_fehler"] in (1, 2)  # das Schreiben läuft nebenher
    f = next(x for x in alles(o) if x["typ"] == "KeyError")
    assert f["anzahl"] == fehler.VORFAELLE_JE_FEHLER + 5 and len(f["vorfaelle"]) == fehler.VORFAELLE_JE_FEHLER
    assert len(alles(o)) == 2 and o.ruf("GET", "/start", g=o.admin)["offene_fehler"] == 2
    o.ruf("POST", f"/fehler/{f['id']}/erledigt", {}, g=o.admin)
    assert [x["status"] for x in alles(o)] == ["offen", "erledigt"]
    kaputt(KeyError("x"))
    f = next(x for x in alles(o) if x["typ"] == "KeyError")
    assert f["status"] == "offen" and f["wieder"]
    o.ruf("POST", "/fehler/gibtsnicht/erledigt", {}, 404, g=o.admin)


def test_ungueltige_anfrage_nennt_nur_das_feld(o: Ordi) -> None:
    r = o.ruf("PUT", "/patienten/x", {"stand": GEHEIM, "daten": {}}, 422)
    assert r["nummer"] == "OH-9002" and r["detail"][0]["loc"] == ["body", "stand"]
    f = alles(o)[0]
    assert (f["ort"], f["aufruf"]) == ("stand", "PUT /api/ordi/patienten/{pid}")


def test_nur_admin_sieht_die_liste(o: Ordi) -> None:
    o.ruf("GET", "/fehler", status=403)
    o.ruf("POST", "/fehler/x/erledigt", {}, 403)
    o.ruf("POST", "/test/fehler", status=403)
    assert o.ruf("GET", "/start")["offene_fehler"] == 0
    assert len(o.ruf("GET", "/fehlercodes")) == len(fehler.katalog())


def test_testfehler_nur_im_testmodus(o: Ordi) -> None:
    c = TestClient(erzeuge_app(o.k, testmodus=False), raise_server_exceptions=False)
    assert c.post("/api/ordi/test/fehler", headers=o.admin._kopf()).status_code == 404


def _sqlite(nr: int) -> sqlite3.OperationalError:
    e = sqlite3.OperationalError("x")
    e.sqlite_errorcode = nr
    return e


@pytest.mark.parametrize(
    ("exc", "erwartet"),
    [
        (_sqlite(sqlite3.SQLITE_BUSY), "datenbank_gesperrt"),
        (_sqlite(sqlite3.SQLITE_BUSY | (2 << 8)), "datenbank_gesperrt"),  # erweiterter Code
        (_sqlite(sqlite3.SQLITE_CORRUPT), "datenbank_beschaedigt"),
        (sqlite3.IntegrityError("x"), "server_fehler"),
        (OSError(errno.ENOSPC, "voll"), "platte_voll"),
        (PermissionError("x"), "dateizugriff"),
        (ConnectionResetError("x"), "server_fehler"),
        (Problem(409, "x", "x"), "server_fehler"),
    ],
)
def test_ausnahmen_bekommen_den_passenden_code(exc: BaseException, erwartet: str) -> None:
    assert fehler.schluessel_fuer(exc) == erwartet


# ── Sammler ──────────────────────────────────────────────────────────────
def test_melden_mitten_in_einer_transaktion_blockiert_nicht(o: Ordi) -> None:
    s = sammler(o)
    with Transaktion(o.k.conn):
        o.k.conn.execute("UPDATE raum SET name = name")
        s.melden("server_fehler")
        assert not s.warte(0.1)  # wartet auf die Datenbank, nicht wir auf ihn
    assert s.warte() and fehler.anzahl_offen(o.k) == 1


def test_viele_threads_verlieren_nichts(o: Ordi) -> None:
    s = sammler(o)
    faeden = [
        threading.Thread(target=lambda: [s.melden("server_fehler") for _ in range(10)]) for _ in range(8)
    ]
    for t in faeden:
        t.start()
    for t in faeden:
        t.join()
    assert s.warte() and alles(o)[0]["anzahl"] == 80


def test_kaputte_datenbank_stoert_niemanden(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    from chairside.zeit import FesteUhr

    s = fehler.Sammler(tmp_path / "gibtsnicht" / "x.db", FesteUhr(), "1")
    assert len(s.melden("server_fehler")) == 6 and s.warte()
    assert "fehler_nicht_gespeichert" in caplog.messages


def test_alte_fehler_verschwinden(o: Ordi) -> None:
    s = sammler(o)
    s.melden("server_fehler", typ="Alt")
    assert s.warte()
    o.uhr.vor(days=fehler.AUFHEBEN_TAGE + 1)
    s.melden("server_fehler", typ="Neu")
    assert s.warte()
    assert [f["typ"] for f in fehler.liste(o.k)] == ["Neu"]
    assert o.k.conn.execute("SELECT COUNT(*) FROM ordi_fehler_vorfall").fetchone()[0] == 1


# ── Hintergrunddienste ───────────────────────────────────────────────────
def test_hintergrunddienste_kommen_aus_dem_log(o: Ordi) -> None:
    faenger = fehler.Protokollfaenger(sammler(o))
    log = logging.getLogger("chairside.worker")
    log.addHandler(faenger)
    try:
        log.warning("job_fehler", extra={"fehler_code": LlmFehler.__name__, "status": "neu"})
        log.warning("job_fehler", extra={"fehler_code": "KeyError", "status": "tot"})
        log.warning("Extraktion %s", GEHEIM)  # unbekannte Warnung: nichts
        try:
            raise RuntimeError(GEHEIM)
        except RuntimeError:
            log.exception("worker_schleife")
    finally:
        log.removeHandler(faenger)
    nach_typ = {f["typ"]: f for f in alles(o)}
    assert {t: f["nummer"] for t, f in nach_typ.items()} == {
        "LlmFehler": "OH-5302",
        "KeyError": "OH-5304",
        "RuntimeError": "OH-9003",
    }
    assert GEHEIM not in str(nach_typ)


def test_eine_ausnahme_zaehlt_nur_einmal(o: Ordi) -> None:
    exc = KeyError("x")
    s = sammler(o)
    erst = s.ausnahme(exc)
    record = logging.LogRecord("uvicorn.error", logging.ERROR, "", 0, "x", (), (KeyError, exc, None))
    fehler.Protokollfaenger(s).emit(record)
    assert s.ausnahme(exc) == erst and alles(o)[0]["anzahl"] == 1


# ── Oberfläche ───────────────────────────────────────────────────────────
def test_browser_meldet_nur_feste_formen(o: Ordi) -> None:
    gut = {"schluessel": "oberflaeche_fehler", "typ": "TypeError", "bereich": "finanz", "anzahl": 3,
           "spur": ["kartei.js:12 oeffne", GEHEIM, "app.js:3"]}  # fmt: skip
    o.ruf("POST", "/fehler", gut)
    f = alles(o)[0]
    assert (f["nummer"], f["anzahl"], f["aufruf"]) == ("OH-8003", 3, "Bereich finanz")
    assert f["spur"] == ["app.js:3", "kartei.js:12 oeffne"] and f["ort"] == "kartei.js oeffne"
    o.ruf("POST", "/fehler", {**gut, "typ": GEHEIM}, 422)
    o.ruf(
        "POST", "/fehler", {**gut, "schluessel": "datenbank_beschaedigt"}
    )  # darf der Browser nicht behaupten
    assert {f["nummer"] for f in alles(o)} == {"OH-8003", "OH-9002"} and GEHEIM not in str(alles(o))


# ── Konsole ──────────────────────────────────────────────────────────────
def test_gescheiterte_sicherung_steht_in_der_liste(o: Ordi, capsys: pytest.CaptureFixture[str]) -> None:
    daten = str(o.k.daten)
    (o.k.daten.parent / "datei").write_text("x")
    ziel = str(o.k.daten.parent / "datei" / "ziel")  # Ordner in einer Datei: geht nirgends
    assert cli.main(["--daten", daten, "sichern", "--ziel", ziel]) == 1
    assert "OH-9106" in capsys.readouterr().err
    assert cli.main(["--daten", daten, "fehler"]) == 0
    assert "Tägliche Sicherung ist gescheitert" in capsys.readouterr().out
