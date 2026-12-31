"""Zustand des Servers für die Verwaltung: läuft seit, Datenbank, letzte Sicherung."""

from __future__ import annotations

import json
import re
import socket
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from chairside.auth import WIEN, Sitzung
from chairside.kern import Kern
from ordi.basis import rolle

_ORDNER = re.compile(r"^ordi-\d{8}-\d{6}$")  # fertige Sicherungen aus ordi/cli.py, ohne „.unfertig“


def _sicherungsziel(k: Kern) -> Path | None:
    """Legt windows/server-einrichten.ps1 fest. Fehlt im Testmodus."""
    try:
        roh = json.loads((k.daten.parent / "installation.json").read_text(encoding="utf-8-sig"))
        return Path(roh["sicherung"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def sicherung(k: Kern) -> dict[str, Any] | None:
    ziel = _sicherungsziel(k)
    if ziel is None:
        return None
    try:
        fertige = sorted(p.name for p in ziel.iterdir() if _ORDNER.match(p.name))
    except OSError:
        fertige = []  # Laufwerk fehlt: genau das soll die Verwaltung sehen
    zuletzt = datetime.strptime(fertige[-1], "ordi-%Y%m%d-%H%M%S").replace(tzinfo=WIEN) if fertige else None
    return {
        "ziel": str(ziel),
        "anzahl": len(fertige),
        "zuletzt": zuletzt.isoformat() if zuletzt else None,
        # läuft täglich; zwei Stunden Luft, falls der Server zur Sicherungszeit aus war
        "aktuell": zuletzt is not None and k.uhr.jetzt() - zuletzt < timedelta(hours=26),
    }


def zustand(k: Kern, s: Sitzung, gestartet: str) -> dict[str, Any]:
    rolle(s, "admin")
    return {
        "rechner": socket.gethostname(),
        "port": k.e.server.port,
        "gestartet": gestartet,
        "datenbank_mb": round(sum(p.stat().st_size for p in k.daten.glob("chairside.db*")) / 1_000_000, 1),
        "sicherung": sicherung(k),
    }
