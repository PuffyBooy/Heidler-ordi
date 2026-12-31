"""HTTP-Oberfläche: hängt die Ordinationssoftware an den Chairside-Server.

`/api/v1/…` und `/ws/…` sind unverändert Chairside (Anmeldung, Geräte, Aufnahme, Freigabe, iPad-Apps).
`/api/ordi/…` ist die Ordinationssoftware. Alles andere sind die Dateien der Oberfläche (`web/`).
"""

import mimetypes
from collections.abc import Iterator
from datetime import date
from importlib import resources
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote

from fastapi import Depends, FastAPI, File, Form, Header, Query, Request, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from chairside import api as chairside_api
from chairside import audit, auth, behandlung, stammdaten
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from ordi import (
    __version__,
    akte,
    basis,
    betrieb,
    bruecke,
    fehler,
    finanz,
    kartei,
    patienten,
    plaene,
    sms,
    termine,
    umstieg,
    vorschlaege,
)

# Windows liest Dateitypen aus der Registrierung, dort steht für .js oft text/plain
for _endung, _typ in ((".js", "text/javascript"), (".css", "text/css"), (".svg", "image/svg+xml"),
                      (".webmanifest", "application/manifest+json")):  # fmt: skip
    mimetypes.add_type(_typ, _endung)

P = "/api/ordi"
WEB = Path(str(resources.files(__package__).joinpath("web")))
BEISPIELE = Path(str(resources.files("chairside").joinpath("beispiele")))

CSP = (
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' wss: ws:;"
    " frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)


class Zeilen(BaseModel):
    zeilen: list[dict[str, Any]] = Field(min_length=1, max_length=64)


class PatientAenderung(BaseModel):
    stand: int
    daten: dict[str, Any]


class LeistungAnfrage(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    leiste: str = "keine"
    gruppe: str = Field("", max_length=20)
    farbe: str = Field("", max_length=20)
    symbol: str = Field("", max_length=20)
    zahn: bool = False
    flaechen: bool = False
    abrechnung: str = "P"
    preis_cent: int = Field(0, ge=0, le=100_000_00)
    chairside: str = Field("", max_length=40)
    aktiv: bool = True


class PlanNeu(BaseModel):
    name: str = ""
    kopie_von: str | None = None


class PlanAenderung(BaseModel):
    name: str | None = None
    status: str | None = None
    loeschen: bool = False


class RechnungNeu(BaseModel):
    kartei_ids: list[str]


class ZahlungNeu(BaseModel):
    rechnung_id: str
    art: str
    betrag_cent: int
    datum: str | None = None


class TerminAnfrage(BaseModel):
    datum: str
    von: str
    bis: str
    raum_id: str
    patient_id: str | None = None
    behandler_id: str | None = None
    art_id: str | None = None
    titel: str = ""
    notiz: str = ""
    trotzdem: bool = False


class StandAnfrage(BaseModel):
    stand: str


class ParoAnfrage(BaseModel):
    zaehne: dict[str, dict[str, Any]]


class VorschlagAnnahme(BaseModel):
    """Was die Person nach dem Ansehen bestätigt, also auch geänderte Angaben."""

    status: dict[str, Any] | None = None
    positionen: list[dict[str, Any]] = Field(default_factory=list, max_length=64)
    termin: TerminAnfrage | None = None


class DokumentPfade(BaseModel):
    pfade: list[str] = Field(max_length=100_000)
    ordner_ist_nummer: bool = False


class BeispielAnfrage(BaseModel):
    termin_id: str


class SmsZugang(BaseModel):
    token: str = Field(max_length=300)


class SmsTest(BaseModel):
    nummer: str = Field(max_length=40)


class ErledigtAnfrage(BaseModel):
    erledigt: bool = True


def _fehler_beantworten(app: FastAPI, sammler: fehler.Sammler) -> None:
    """Jede Fehlerantwort trägt ihren festen Code (`nummer`), Gesammeltes auch die Vorfallnummer.
    Für die iPad-App kommen nur Felder dazu, die bisherigen bleiben gleich."""

    def aufruf(a: Request) -> str:
        # das Muster der Route, nie die Adresse selbst: dort stehen IDs und Suchbegriffe
        return f"{a.method} {getattr(a.scope.get('route'), 'path', '(unbekannt)')}"

    def antwort(status: int, c: fehler.Code, titel: str, vorfall: str | None, **rest: Any) -> JSONResponse:
        inhalt = {"type": f"https://chairside.local/fehler/{c.schluessel}", "title": titel, "status": status,
                  "code": c.schluessel, **rest, "nummer": c.nummer}  # fmt: skip
        if vorfall:
            inhalt["vorfall"] = vorfall
        return JSONResponse(inhalt, status, {"Cache-Control": "no-store"}, "application/problem+json")

    async def problem(a: Request, p: Exception) -> JSONResponse:
        assert isinstance(p, Problem)
        c, vorfall = fehler.code(p.code), None
        if c.stufe != "hinweis":
            vorfall = sammler.melden(
                c.schluessel, aufruf=aufruf(a), geraet_id=getattr(a.state, "geraet_id", None)
            )
        return antwort(p.status, c, p.titel, vorfall, **{**p.extra, "code": p.code})

    async def eingabe(a: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, RequestValidationError)
        # nur Feldnamen aus unseren Modellen, nie Werte
        felder = sorted({x["loc"][1] for x in exc.errors() if len(x["loc"]) > 1 and isinstance(x["loc"][1], str)
                         and x["type"] != "extra_forbidden"})  # fmt: skip
        vorfall = sammler.melden("eingabe_ungueltig", aufruf=aufruf(a), ort=", ".join(felder[:5]),
                                 geraet_id=getattr(a.state, "geraet_id", None))  # fmt: skip
        c = fehler.code("eingabe_ungueltig")
        return antwort(422, c, c.titel, vorfall, detail=jsonable_encoder(exc.errors()))

    async def unerwartet(a: Request, exc: Exception) -> JSONResponse:
        schluessel, vorfall = sammler.ausnahme(
            exc, aufruf=aufruf(a), geraet_id=getattr(a.state, "geraet_id", None)
        )
        c = fehler.code(schluessel)
        return antwort(500, c, c.titel, vorfall)

    app.add_exception_handler(Problem, problem)
    app.add_exception_handler(RequestValidationError, eingabe)
    app.add_exception_handler(Exception, unerwartet)


def erzeuge_app(
    k: Kern, ca_fingerabdruck: str | None = None, server_adresse: str | None = None, testmodus: bool = False
) -> FastAPI:
    basis.migriere(k.conn)
    k.aufnahme_erlaubt = lambda: basis.chairside_an(k)
    app = chairside_api.erzeuge_app(k, ca_fingerabdruck, server_adresse, testmodus=testmodus)
    app.title = "Heidler Ordination"
    v = patienten.Verzeichnis()
    sammler = fehler.Sammler(k.daten / "chairside.db", k.uhr, __version__)
    app.state.fehler = sammler
    _fehler_beantworten(app, sammler)

    def kern() -> Iterator[Kern]:
        with k.sperre:
            yield k

    def sitzung(
        kk: Annotated[Kern, Depends(kern)],
        anfrage: Request,
        authorization: Annotated[str | None, Header()] = None,
    ) -> Sitzung:
        if not authorization or not authorization.startswith("Bearer "):
            raise Problem(401, "nicht_angemeldet", "Bitte anmelden")
        s = auth.sitzung_aus_token(kk.conn, kk.uhr, kk.e.server, authorization[7:])
        anfrage.state.geraet_id = s.geraet_id  # bei einem Fehler: an welchem Platz
        return s

    K = Annotated[Kern, Depends(kern)]
    S = Annotated[Sitzung, Depends(sitzung)]

    @app.middleware("http")
    async def kopfzeilen(anfrage: Request, weiter: Any) -> Any:
        antwort = await weiter(anfrage)
        antwort.headers["X-Content-Type-Options"] = "nosniff"
        antwort.headers["Referrer-Policy"] = "no-referrer"
        if anfrage.url.path.startswith("/api/"):
            antwort.headers["Cache-Control"] = "no-store"
        elif not anfrage.url.path.startswith(("/docs", "/redoc")):
            antwort.headers["Content-Security-Policy"] = CSP
            antwort.headers["Cache-Control"] = "no-cache"
        return antwort

    # ── Start ────────────────────────────────────────────────────────────
    @app.get(P + "/lebt", tags=["Ordination"])
    def lebt() -> dict[str, Any]:
        """Für Installation und Überwachung, ohne Anmeldung und ohne Daten."""
        return {"status": "ok", "version": __version__, "testmodus": testmodus}

    @app.get(P + "/start", tags=["Ordination"])
    def start(kk: K, s: S) -> dict[str, Any]:
        """Alles, was die Oberfläche einmal nach der Anmeldung braucht."""
        return {
            "version": __version__,
            "testmodus": testmodus,
            "heute": basis.heute(kk).isoformat(),
            "einstellungen": basis.einstellungen(kk),
            "katalog": kartei.katalog(kk),
            "terminarten": termine.arten(kk),
            "raeume": stammdaten.raeume(kk),
            "kategorien": akte.KATEGORIEN,
            "offene_fehler": fehler.anzahl_offen(kk) if s.hat("admin") else 0,
            "personen": [
                {
                    "id": r["id"],
                    "kuerzel": r["kuerzel"],
                    "name": r["anzeigename"],
                    "arzt": "arzt" in r["rollen"],
                }
                for r in kk.conn.execute("SELECT * FROM benutzer WHERE aktiv = 1 ORDER BY kuerzel")
            ],
        }

    @app.put(P + "/einstellungen", tags=["Ordination"])
    def einstellungen_setzen(werte: dict[str, Any], kk: K, s: S) -> dict[str, Any]:
        basis.rolle(s, "admin")
        import json

        for name, wert in werte.items():
            if name not in basis.STANDARD or type(wert) is not type(basis.STANDARD[name]):
                raise Problem(422, "einstellung_ungueltig", f"Einstellung {name} ist ungültig")
        neu = {**basis.einstellungen(kk), **werte}
        if not (
            0 <= neu["zahlungsziel_tage"] <= 180
            and neu["kalender_raster_min"] in (5, 10, 15, 20, 30)
            and "00:00" <= neu["kalender_von"] < neu["kalender_bis"] <= "23:59"
        ):
            raise Problem(
                422, "einstellung_ungueltig", "Zahlungsziel, Raster oder Kalenderzeiten sind ungültig"
            )
        sms.pruefe_einstellungen(kk, neu, testmodus)
        if not neu["chairside"] and basis.chairside_an(kk) and (
            kk.conn.execute("SELECT 1 FROM behandlung WHERE status = 'aufnahme'").fetchone()
        ):  # fmt: skip
            raise Problem(409, "aufnahme_laeuft", "Es läuft gerade eine Aufnahme. Bitte zuerst beenden")
        with Transaktion(kk.conn):
            for name, wert in werte.items():
                kk.conn.execute(
                    "INSERT INTO ordi_einstellung VALUES (?,?) ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert",
                    (name, json.dumps(wert, ensure_ascii=False)),
                )
            audit.schreibe(kk.conn, kk.uhr, s.benutzer_id, "einstellungen_geaendert", "praxis", "praxis",
                           {"felder": sorted(werte)}, geraet_id=s.geraet_id)  # fmt: skip
        return basis.einstellungen(kk)

    # ── Patient:innen ────────────────────────────────────────────────────
    @app.get(P + "/patienten", tags=["Ordination"])
    def suche(kk: K, s: S, suche: str = "", archiv: bool = False) -> list[dict[str, Any]]:
        return patienten.suchen(kk, s, v, suche, archiv)

    @app.post(P + "/patienten", tags=["Ordination"])
    def patient_neu(daten: dict[str, Any], kk: K, s: S) -> dict[str, Any]:
        return patienten.anlegen(kk, s, daten)

    @app.put(P + "/patienten/{pid}", tags=["Ordination"])
    def patient_aendern(pid: str, a: PatientAenderung, kk: K, s: S) -> dict[str, Any]:
        return patienten.aendern(kk, s, pid, a.stand, a.daten)

    @app.get(P + "/patienten/{pid}/akte", tags=["Ordination"])
    def akte_lesen(pid: str, kk: K, s: S) -> dict[str, Any]:
        bruecke.uebernimm_freigegebene(kk)
        p = patienten.lesen(kk, s, pid)
        cs = stammdaten.patient(kk, s, pid)
        with Transaktion(kk.conn):
            audit.schreibe(
                kk.conn, kk.uhr, s.benutzer_id, "akte_geoeffnet", "patient", pid, geraet_id=s.geraet_id
            )
        return {
            "patient": p,
            "kartei": kartei.liste(kk, s, pid),
            "plaene": plaene.liste(kk, s, pid),
            "konto": finanz.konto(kk, s, pid),
            "termine": termine.von_patient(kk, s, v, pid),
            "paro": akte.paro_liste(kk, s, pid),
            "dokumente": akte.dokumente(kk, s, pid),
            "einwilligung": cs["einwilligung"],
            "letzte_kurzfassung": cs["letzte_kurzfassung"],
            "behandlungen": behandlung.liste(kk, s, None, None, None, pid),
            "vorschlaege": vorschlaege.liste(kk, s, pid),
            "chairside": basis.chairside_an(kk),
        }

    @app.get(P + "/recall", tags=["Ordination"])
    def recall(kk: K, s: S) -> list[dict[str, Any]]:
        return patienten.recall_liste(kk, s, v)

    # ── Umstieg von Softdent ─────────────────────────────────────────────
    @app.get(P + "/umstieg", tags=["Umstieg"])
    def umstieg_stand(kk: K, s: S) -> dict[str, Any]:
        return umstieg.stand(kk, s)

    @app.post(P + "/umstieg/dateien", tags=["Umstieg"])
    def umstieg_dateien(kk: K, s: S, dateien: Annotated[list[UploadFile], File()],
                        wahl: Annotated[str, Form()] = "{}", probe: Annotated[bool, Form()] = True) -> dict[str, Any]:  # fmt: skip
        """`wahl`: {Dateiname: {"art": …, "zuordnung": {Feld: Spalte}}}, nur was von der Erkennung abweicht."""
        basis.rolle(s, "admin")
        roh = [(d.filename or "Datei", d.file.read(umstieg.MAX_DATEI + 1)) for d in dateien]
        return umstieg.uebernehmen(kk, s, roh, umstieg.lies_wahl(wahl), probe)

    @app.post(P + "/umstieg/dokumente/pruefen", tags=["Umstieg"])
    def umstieg_dokumente_pruefen(a: DokumentPfade, kk: K, s: S) -> list[dict[str, Any] | None]:
        return umstieg.dokumente_pruefen(kk, s, a.pfade, a.ordner_ist_nummer)

    @app.post(P + "/umstieg/dokumente", tags=["Umstieg"])
    def umstieg_dokument(
        kk: K, s: S, datei: Annotated[UploadFile, File()], patient_id: Annotated[str, Form()],
        pfad: Annotated[str, Form()], datum: Annotated[str, Form()] = "",
    ) -> dict[str, Any]:  # fmt: skip
        daten = datei.file.read(akte.MAX_DATEI + 1)
        return {"neu": umstieg.dokument(kk, s, patient_id, pfad, datei.content_type or "", datum, daten)}

    # ── Kartei ───────────────────────────────────────────────────────────
    @app.get(P + "/patienten/{pid}/kartei", tags=["Ordination"])
    def kartei_lesen(pid: str, kk: K, s: S, historie: bool = False) -> list[dict[str, Any]]:
        return kartei.liste(kk, s, pid, historie)

    @app.post(P + "/patienten/{pid}/kartei", tags=["Ordination"])
    def kartei_neu(pid: str, a: Zeilen, kk: K, s: S) -> dict[str, Any]:
        return {"ids": kartei.eintragen(kk, s, pid, a.zeilen)}

    @app.put(P + "/kartei/{kid}", tags=["Ordination"])
    def kartei_aendern(kid: str, werte: dict[str, Any], kk: K, s: S) -> dict[str, Any]:
        return {"id": kartei.aendern(kk, s, kid, werte)}

    @app.delete(P + "/kartei/{kid}", tags=["Ordination"])
    def kartei_loeschen(kid: str, kk: K, s: S) -> dict[str, Any]:
        kartei.loeschen(kk, s, kid)
        return {"status": "ok"}

    @app.get(P + "/leistungsliste", tags=["Ordination"])
    def leistungsliste(kk: K, s: S, von: str, bis: str) -> list[dict[str, Any]]:
        bruecke.uebernimm_freigegebene(kk)
        personen = {r["patient_id"]: patienten.kurz(r, d) for r, d in v.alle(kk)}
        return [
            {**z, "patient": personen.get(z["patient_id"])} for z in kartei.leistungsliste(kk, s, von, bis)
        ]

    @app.put(P + "/katalog/{code}", tags=["Ordination"])
    def katalog_setzen(code: str, a: LeistungAnfrage, kk: K, s: S) -> list[dict[str, Any]]:
        return kartei.katalog_setzen(kk, s, code, a.model_dump())

    # ── Heilkostenpläne ──────────────────────────────────────────────────
    @app.post(P + "/patienten/{pid}/plaene", tags=["Ordination"])
    def plan_neu(pid: str, a: PlanNeu, kk: K, s: S) -> dict[str, Any]:
        return {"id": plaene.anlegen(kk, s, pid, a.name, a.kopie_von)}

    @app.patch(P + "/plaene/{plan_id}", tags=["Ordination"])
    def plan_aendern(plan_id: str, a: PlanAenderung, kk: K, s: S) -> dict[str, Any]:
        plaene.aendern(kk, s, plan_id, a.name, a.status, a.loeschen)
        return {"status": "ok"}

    @app.post(P + "/plaene/{plan_id}/positionen", tags=["Ordination"])
    def plan_position(plan_id: str, a: Zeilen, kk: K, s: S) -> dict[str, Any]:
        return {"ids": plaene.positionen_dazu(kk, s, plan_id, a.zeilen)}

    @app.delete(P + "/planpositionen/{xid}", tags=["Ordination"])
    def plan_position_weg(xid: str, kk: K, s: S) -> dict[str, Any]:
        plaene.position_loeschen(kk, s, xid)
        return {"status": "ok"}

    @app.post(P + "/planpositionen/{xid}/kartei", tags=["Ordination"])
    def plan_in_kartei(xid: str, kk: K, s: S) -> dict[str, Any]:
        return {"id": plaene.in_kartei(kk, s, xid)}

    @app.get(P + "/patienten/{pid}/plaene/{plan_id}/druck", tags=["Ordination"])
    def plan_druck(pid: str, plan_id: str, kk: K, s: S) -> HTMLResponse:
        return HTMLResponse(finanz.plan_html(kk, s, pid, plan_id))

    # ── Finanz ───────────────────────────────────────────────────────────
    @app.post(P + "/patienten/{pid}/rechnungen", tags=["Ordination"])
    def rechnung_neu(pid: str, a: RechnungNeu, kk: K, s: S) -> dict[str, Any]:
        return {"id": finanz.rechnung_erstellen(kk, s, pid, a.kartei_ids)}

    @app.post(P + "/rechnungen/{rid}/storno", tags=["Ordination"])
    def rechnung_storno(rid: str, kk: K, s: S) -> dict[str, Any]:
        return {"id": finanz.rechnung_stornieren(kk, s, rid)}

    @app.post(P + "/rechnungen/{rid}/mahnen", tags=["Ordination"])
    def mahnen(rid: str, kk: K, s: S) -> dict[str, Any]:
        return finanz.mahnen(kk, s, rid)

    @app.get(P + "/rechnungen/{rid}/druck", tags=["Ordination"])
    def rechnung_druck(rid: str, kk: K, s: S, mahnung: bool = False) -> HTMLResponse:
        return HTMLResponse(finanz.rechnung_html(kk, s, rid, mahnung))

    @app.post(P + "/patienten/{pid}/zahlungen", tags=["Ordination"])
    def zahlung(pid: str, a: ZahlungNeu, kk: K, s: S) -> dict[str, Any]:
        return {"id": finanz.zahlung_buchen(kk, s, pid, a.rechnung_id, a.art, a.betrag_cent, a.datum)}

    @app.post(P + "/zahlungen/{zid}/storno", tags=["Ordination"])
    def zahlung_storno(zid: str, kk: K, s: S) -> dict[str, Any]:
        finanz.zahlung_stornieren(kk, s, zid)
        return {"status": "ok"}

    @app.get(P + "/offene-posten", tags=["Ordination"])
    def offene_posten(kk: K, s: S) -> list[dict[str, Any]]:
        personen = {r["patient_id"]: patienten.kurz(r, d) for r, d in v.alle(kk)}
        return [{**r, "patient": personen.get(r["patient_id"])} for r in finanz.offene_posten(kk, s)]

    # ── Kalender ─────────────────────────────────────────────────────────
    @app.get(P + "/termine", tags=["Ordination"])
    def termine_lesen(kk: K, s: S, von: date, bis: date) -> list[dict[str, Any]]:
        return termine.zeitraum(kk, s, v, von, bis)

    @app.post(P + "/termine", tags=["Ordination"])
    def termin_neu(a: TerminAnfrage, kk: K, s: S) -> dict[str, Any]:
        return {"id": termine.speichern(kk, s, a.model_dump())}

    @app.put(P + "/termine/{tid}", tags=["Ordination"])
    def termin_aendern(tid: str, a: TerminAnfrage, kk: K, s: S) -> dict[str, Any]:
        return {"id": termine.speichern(kk, s, a.model_dump(), tid)}

    @app.post(P + "/termine/{tid}/stand", tags=["Ordination"])
    def termin_stand(tid: str, a: StandAnfrage, kk: K, s: S) -> dict[str, Any]:
        termine.stand_setzen(kk, s, tid, a.stand)
        return {"status": "ok"}

    @app.get(P + "/freie-termine", tags=["Ordination"])
    def freie_termine(
        kk: K, s: S, dauer: int, ab: date | None = None, raum_id: str | None = None,
        behandler_id: str | None = None, tage: Annotated[str, Query(pattern=r"^[0-6]{1,7}$")] = "01234",
    ) -> list[dict[str, Any]]:  # fmt: skip
        return termine.freie(kk, s, dauer, ab, raum_id, behandler_id, {int(t) for t in tage})

    # ── Paro und Dokumente ───────────────────────────────────────────────
    @app.put(P + "/patienten/{pid}/paro", tags=["Ordination"])
    def paro(pid: str, a: ParoAnfrage, kk: K, s: S) -> list[dict[str, Any]]:
        patienten.lesen(kk, s, pid)
        akte.paro_speichern(kk, s, pid, a.zaehne)
        return akte.paro_liste(kk, s, pid)

    @app.post(P + "/patienten/{pid}/dokumente", tags=["Ordination"])
    def dokument_neu(pid: str, kk: K, s: S, datei: Annotated[UploadFile, File()],
                     kategorie: Annotated[str, Form()] = "Sonstiges") -> dict[str, Any]:  # fmt: skip
        daten = datei.file.read(akte.MAX_DATEI + 1)
        return {"id": akte.dokument_ablegen(kk, s, pid, datei.filename or "", datei.content_type or "", kategorie, daten)}  # fmt: skip

    @app.get(P + "/dokumente/{did}", tags=["Ordination"])
    def dokument(did: str, kk: K, s: S) -> Response:
        name, typ, daten = akte.dokument_lesen(kk, s, did)
        zeigen = typ in akte.ANZEIGBAR
        return Response(daten, media_type=typ if zeigen else "application/octet-stream", headers={
            "Content-Disposition": f"{'inline' if zeigen else 'attachment'}; filename*=UTF-8''{quote(name)}"})  # fmt: skip

    @app.delete(P + "/dokumente/{did}", tags=["Ordination"])
    def dokument_weg(did: str, kk: K, s: S) -> dict[str, Any]:
        akte.dokument_loeschen(kk, s, did)
        return {"status": "ok"}

    # ── Chairside ────────────────────────────────────────────────────────
    @app.get(P + "/chairside", tags=["Ordination"])
    def chairside_uebersicht(kk: K, s: S) -> dict[str, Any]:
        """Offene Aufnahmen und Einträge aller Räume mit Namen, für die Freigaben-Liste."""
        basis.team(s)
        bruecke.uebernimm_freigegebene(kk)
        personen = {r["patient_id"]: patienten.kurz(r, d) for r, d in v.alle(kk)}
        namen = basis.kuerzel(kk)
        offen = [
            {**behandlung.status(kk, s, r["id"]), "patient": personen.get(r["patient_id"]),
             "behandler": namen.get(r["behandler_id"], "")}
            for r in kk.conn.execute(
                "SELECT id, patient_id, behandler_id FROM behandlung WHERE status NOT IN"
                " ('abgebrochen','abgeschlossen','uebertragen') ORDER BY erstellt_am").fetchall()
        ]  # fmt: skip
        return {
            "offen": offen,
            "uebernahme_fehler": bruecke.fehlgeschlagene(kk),
            "vorschlaege": [{"patient": personen.get(p), "anzahl": n} for p, n in vorschlaege.je_patient(kk)],
        }

    @app.post(P + "/vorschlaege/{vid}/annehmen", tags=["Ordination"])
    def vorschlag_annehmen(vid: str, a: VorschlagAnnahme, kk: K, s: S) -> dict[str, Any]:
        return {"id": vorschlaege.annehmen(kk, s, vid, a.status, a.positionen,
                                           a.termin.model_dump() if a.termin else None)}  # fmt: skip

    @app.post(P + "/vorschlaege/{vid}/verwerfen", tags=["Ordination"])
    def vorschlag_verwerfen(vid: str, kk: K, s: S) -> dict[str, Any]:
        vorschlaege.verwerfen(kk, s, vid)
        return {"status": "ok"}

    @app.get(P + "/chairside/offen", tags=["Ordination"])
    def chairside_offen(kk: K, s: S) -> dict[str, int]:
        """Nur Anzahlen, für die Rückfrage vor dem Ausschalten (Admin sieht keine Patientendaten)."""
        basis.rolle(s, "admin")

        def zahl(sql: str) -> int:
            return int(kk.conn.execute(f"SELECT COUNT(*) FROM {sql}").fetchone()[0])

        return {
            "entwuerfe": zahl("behandlung WHERE status NOT IN ('abgebrochen','abgeschlossen','uebertragen')"),
            "vorschlaege": zahl("ordi_vorschlag WHERE status = 'offen'"),
            "aufgaben": zahl("aufgabe WHERE status = 'offen'"),
        }

    gestartet = k.uhr.iso()

    @app.get(P + "/server", tags=["Ordination"])
    def server_zustand(kk: K, s: S) -> dict[str, Any]:
        return betrieb.zustand(kk, s, gestartet)

    # ── Terminerinnerung per SMS ─────────────────────────────────────────
    @app.get(P + "/sms", tags=["SMS"])
    def sms_uebersicht(kk: K, s: S) -> dict[str, Any]:
        return sms.uebersicht(kk, s, testmodus)

    @app.put(P + "/sms/zugang", tags=["SMS"])
    def sms_zugang(a: SmsZugang, kk: K, s: S) -> dict[str, Any]:
        """Der Token kommt nur herein, nie wieder heraus."""
        sms.zugang_setzen(kk, s, a.token)
        return sms.uebersicht(kk, s, testmodus)

    @app.post(P + "/sms/test", tags=["SMS"])
    def sms_test(a: SmsTest, kk: K, s: S) -> dict[str, Any]:
        """Legt die Test-SMS nur an, verschickt wird sie vom Dienst im Hintergrund."""
        return {"id": sms.test_anlegen(kk, s, a.nummer, testmodus)}

    # ── Fehler-Tracking ──────────────────────────────────────────────────
    @app.get(P + "/fehlercodes", tags=["Fehler"])
    def fehlercodes(s: S) -> list[dict[str, str]]:
        return fehler.codeliste()

    @app.get(P + "/fehler", tags=["Fehler"])
    def fehler_liste(kk: K, s: S) -> list[dict[str, Any]]:
        basis.rolle(s, "admin")
        sammler.warte(1)
        return fehler.liste(kk)

    @app.post(P + "/fehler", tags=["Fehler"])
    def fehler_melden(a: fehler.FehlerMeldung, s: S) -> dict[str, str]:
        return {"vorfall": fehler.aus_oberflaeche(sammler, s, a)}

    @app.post(P + "/fehler/{fid}/erledigt", tags=["Fehler"])
    def fehler_erledigt(fid: str, a: ErledigtAnfrage, kk: K, s: S) -> dict[str, Any]:
        fehler.erledigen(kk, s, fid, a.erledigt)
        return {"status": "ok"}

    @app.post(P + "/test/fehler", tags=["Testmodus"])
    def testfehler(s: S) -> None:
        """Nur im Testmodus: löst absichtlich einen Fehler aus, um das Tracking auszuprobieren."""
        basis.rolle(s, "admin")
        if not testmodus:
            raise nicht_gefunden("Testmodus")
        raise RuntimeError("Absichtlicher Testfehler")

    @app.post(P + "/chairside/uebernehmen", tags=["Ordination"])
    def chairside_uebernehmen(kk: K, s: S) -> dict[str, Any]:
        basis.team(s)
        return {"anzahl": bruecke.nochmal(kk)}

    @app.post(P + "/test/beispiel", tags=["Testmodus"])
    def beispiel(a: BeispielAnfrage, kk: K, s: S) -> dict[str, Any]:
        """Nur im Testmodus: erfundenes Gespräch statt einer Aufnahme."""
        if not testmodus:
            raise nicht_gefunden("Testmodus")
        b = behandlung.anlegen(kk, s, termin_id=a.termin_id, patient_id=None, behandler_id=None, raum_id=None)
        roh = (BEISPIELE / "rollenspiel-04.transkript.json").read_bytes()
        return behandlung.aufnahme_hochladen(kk, s, b["id"], "transkript", roh)

    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
    return app
