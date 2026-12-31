"""Baut die Demoseite für GitHub Pages: dieselbe Oberfläche, statt des Servers antwortet js/demo.js.

    uv run python scripts/demo_bauen.py _site

Katalog, Terminarten und das Beispielgespräch kommen aus dem echten Server, damit die Demo nicht davonläuft.
Alle Personen und Befunde sind erfunden, die Preise stammen aus den Honorar-Richtlinien (PREISQUELLE).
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

# Preise nur für die Demo: Autonome Honorar-Richtlinien (AHR) 2027 der Österreichischen Zahnärztekammer.
# Kürzel -> (Euro, Position in den AHR). Kürzel ohne eindeutige Position fehlen hier und bleiben ohne Preis.
# Kassenleistungen ebenso: Die AHR gelten nur außerhalb der Kassenverträge (§ 1).
PREISQUELLE = {
    "text": "Autonome Honorar-Richtlinien 2027 der Österreichischen Zahnärztekammer, gültig ab 1. Jänner 2027",
    "url": "https://bgld.zahnaerztekammer.at/patientinnen/infocenter/autonome-honorarrichtlinien/",
}
PREISE = {
    "K1": (144, "F1 Composite, Seitzahnbereich"),
    "K2": (208, "F2 Composite, Seitzahnbereich"),
    "KM": (271, "F3 Composite, Seitzahnbereich"),
    "Kon": (38, "Kontrolluntersuchung (Recallpatient)"),
    "MHyg": (126, "Prophylaxe, bis zu 30 Minuten"),
    "Vers": (64, "Fissurenversiegelung je Zahn"),
    "PSI": (64, "Parodontale Grunduntersuchung, Spanne 64 bis 120 €"),
    "VMK": (1005, "VMK-Standardkrone"),
    "VKK": (1376, "Vollkeramikkrone"),
    "VGK": (986, "Vollgusskrone"),
    "BrG": (1005, "VMK-Standardzwischenglied"),
    "Tele": (1376, "Teleskop-Krone, Vollguss"),
    "Prov": (242, "Provisorische Schutzkrone, ohne Materialkosten"),
    "Onl": (986, "Vollgusskrone, ¾-Krone, Onlay"),
    "TotP": (1825, "Totale Prothese"),
    "Rep": (308, "Reparatur Kunststoff: Sprung, Bruch, Wiederbefestigung"),
    "Impl": (1794, "Einfache Implantation inkl. Verschlussschraube"),
    "KFOd": (418, "Diagnosepaket I"),
}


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
            euro, x["preis_grundlage"] = PREISE.get(x["code"], (0, ""))
            x["preis_cent"] = 100 * euro
        assert PREISE.keys() <= {x["code"] for x in start["katalog"] if x["abrechnung"] == "P"}
        start["preisquelle"] = PREISQUELLE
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
