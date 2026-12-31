"""Wegwerf-Server mit Testuhr und Beispielmodell. Alle Daten sind erfunden."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from chairside.config import Einstellungen
from chairside.extraktion.llm import FakeLlm
from chairside.geraetesim import SimGeraet
from chairside.kern import Kern
from chairside.server import ersteinrichtung
from chairside.worker import Worker
from chairside.zeit import FesteUhr
from fastapi.testclient import TestClient

from ordi import basis
from ordi.app import BEISPIELE, erzeuge_app
from ordi.cli import TEST_ADMIN, TEST_ARZT, TEST_ASSISTENZ, _testdaten


@dataclass
class Ordi:
    k: Kern
    uhr: FesteUhr
    c: TestClient
    worker: Worker
    arzt: SimGeraet
    ass: SimGeraet
    admin: SimGeraet

    def ruf(
        self,
        methode: str,
        pfad: str,
        json: Any = None,
        status: int = 200,
        g: SimGeraet | None = None,
        **kw: Any,
    ) -> Any:
        r = self.c.request(methode, "/api/ordi" + pfad, json=json, headers=(g or self.arzt)._kopf(), **kw)
        assert r.status_code == status, r.text
        return r.json() if "json" in r.headers["content-type"] else r

    def pid(self, name: str = "muster") -> str:
        return str(self.ruf("GET", f"/patienten?suche={name}")[0]["id"])

    def akte(self, pid: str) -> Any:
        return self.ruf("GET", f"/patienten/{pid}/akte")


@pytest.fixture
def o(tmp_path: Path) -> Iterator[Ordi]:
    e = Einstellungen()
    e.server.pin_argon_speicher_kib = 1024
    e.server.pin_argon_zeit = 1
    uhr = FesteUhr(datetime(2027, 1, 11, 6, 0, tzinfo=UTC))
    antwort = str(BEISPIELE / "rollenspiel-01.modellantwort.json")
    k = Kern.oeffne(e, tmp_path / "daten", uhr=uhr, llm_fabrik=lambda: FakeLlm(antwort))
    basis.migriere(k.conn)
    code = ersteinrichtung(k, *TEST_ADMIN)
    _testdaten(k)
    with TestClient(erzeuge_app(k, testmodus=True), base_url="https://testserver") as c:
        admin = SimGeraet(c)
        admin.koppeln(code)
        admin.anmelden_pin(*TEST_ADMIN)
        geraete = []
        for wer in (TEST_ARZT, TEST_ASSISTENZ):
            g = SimGeraet(c)
            g.koppeln(
                admin.post("/geraete/kopplungscode", {"typ": "mac", "name": wer[0], "raum_id": None})["code"]
            )
            g.anmelden_pin(*wer)
            geraete.append(g)
        yield Ordi(k, uhr, c, Worker(k.zweitverbindung(), "test"), *geraete, admin)
