"""Baut die Demoseite für GitHub Pages: dieselbe Oberfläche, statt des Servers antwortet js/demo.js.

    uv run python scripts/demo_bauen.py _site

Katalog, Terminarten und das Beispielgespräch kommen aus dem echten Server, damit die Demo nicht davonläuft.
Alle Daten sind erfunden.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
from datetime import date
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from chairside.config import Einstellungen
from chairside.extraktion.llm import FakeLlm
from chairside.geraetesim import SimGeraet
from chairside.kern import Kern
from chairside.server import ersteinrichtung
from chairside.worker import Worker
from ordi import basis, fehler, finanz
from ordi.app import BEISPIELE, WEB, erzeuge_app
from ordi.cli import TEST_ADMIN, TEST_ARZT, TEST_ASSISTENZ, _testdaten

# Fantasiepreise in Euro, nur für die Demo
PREISE = {"K1": 90, "K2": 130, "KM": 170, "MHyg": 95, "Bl": 350, "Vers": 40, "VMK": 850, "VKK": 950, "VGK": 900,
          "BrG": 800, "Impl": 1400, "ImpA": 450, "Inl": 620, "Onl": 680, "Ven": 780, "Prov": 80, "Kon": 50}  # fmt: skip


def sammle(ordner: Path) -> dict[str, Any]:
    llm = str(BEISPIELE / "rollenspiel-04.modellantwort.json")
    k = Kern.oeffne(Einstellungen(), ordner, llm_fabrik=lambda: FakeLlm(llm))
    basis.migriere(k.conn)
    code = ersteinrichtung(k, *TEST_ADMIN)
    _testdaten(k)
    with TestClient(erzeuge_app(k, testmodus=True)) as c:
        g = SimGeraet(c)
        g.koppeln(code)
        g.anmelden_pin(*TEST_ARZT)

        def ruf(methode: str, pfad: str, **kw: Any) -> Any:
            r = c.request(methode, "/api/ordi" + pfad, headers=g._kopf(), **kw)
            r.raise_for_status()
            return r.json()

        start = ruf("GET", "/start")
        pid = ruf("GET", "/patienten?suche=muster")[0]["id"]
        g.post(f"/patienten/{pid}/einwilligungen", {"umfang": {"aufnahme": True}, "form": "papier_scan"})
        termin = ruf("GET", f"/patienten/{pid}/akte")["termine"][0]["id"]
        bid = ruf("POST", "/test/beispiel", json={"termin_id": termin})["id"]
        Worker(k.zweitverbindung(), "demo").bis_leer()
        erg = {
            "entwurf": g.get(f"/behandlungen/{bid}/entwurf"),
            "fragen": g.get(f"/behandlungen/{bid}/rueckfragen"),
            "transkript": g.get(f"/behandlungen/{bid}/transkript"),
        }
        for r in erg["fragen"]:
            g.post(
                f"/behandlungen/{bid}/rueckfragen/{r['id']}/antwort", {"art": "bestaetigt"}, idempotent=True
            )
        g.freigeben(bid, pin=TEST_ARZT[1])
        vorlage = ruf("GET", f"/patienten/{pid}/akte")["vorschlaege"]
        for v in vorlage:
            if v["art"] == "termin":
                v["tage"] = (date.fromisoformat(v["von"]) - basis.heute(k)).days
        for x in start["katalog"]:
            x["preis_cent"] = 100 * PREISE.get(x["code"], 60 if x["abrechnung"] == "P" else 0)
        return {
            "start": start,
            **erg,
            "vorlage": vorlage,
            "fehlercodes": fehler.codeliste(),
            "druck_css": finanz._CSS,
            "pins": [TEST_ARZT, TEST_ASSISTENZ, TEST_ADMIN],
        }


def main(ziel: Path) -> None:
    if ziel.exists():
        if not (ziel / "demo-daten.json").exists() and any(ziel.iterdir()):
            raise SystemExit(f"{ziel} ist nicht leer und keine frühere Demo, wird nicht überschrieben")
        shutil.rmtree(ziel)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        daten = sammle(Path(tmp) / "daten")
    shutil.copytree(WEB, ziel)
    (ziel / "demo-daten.json").write_text(json.dumps(daten, ensure_ascii=False), encoding="utf-8")
    seite = (ziel / "index.html").read_text(encoding="utf-8")
    neu = seite.replace('<html lang="de">', '<html lang="de" data-demo="1">')
    assert neu != seite
    (ziel / "index.html").write_text(neu, encoding="utf-8")
    print(f"Demo gebaut: {ziel}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "_site").resolve())
