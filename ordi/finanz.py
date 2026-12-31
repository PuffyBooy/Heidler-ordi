"""Honorarnoten, Zahlungen, offene Posten und Mahnungen.

Honorarnoten sind unveränderlich und fortlaufend nummeriert. Zahlungen sind hier nur die Zuordnung zum
Patientenkonto; ein Registrierkassenbeleg (RKSV) entsteht NICHT, dafür bleibt die bestehende Kasse zuständig.
"""

from __future__ import annotations

import html
import json
from datetime import date, timedelta
from typing import Any

from chairside import audit
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import ulid

from ordi import kartei, patienten, plaene
from ordi.basis import datum, einstellungen, heute, kuerzel, team

ZAHLARTEN = {
    "bar": "Bar",
    "bankomat": "Bankomat",
    "kreditkarte": "Kreditkarte",
    "ueberweisung": "Überweisung",
}


def nummer(r: Any) -> str:
    return f"{r['jahr']}-{r['lfd']:04d}"


def _empfaenger(p: dict[str, Any]) -> list[str]:
    if p["rechnung_an"]:
        return [z for z in p["rechnung_an"].splitlines() if z.strip()]
    name = " ".join(x for x in (p["anrede"], p["titel"], p["vorname"], p["nachname"]) if x)
    return [x for x in (name, p["strasse"], f"{p['plz']} {p['ort']}".strip(), p["land"]) if x]


def _neue_rechnung(k: Kern, s: Sitzung, pid: str, tag: str, faellig: str, betrag: int, inhalt: dict[str, Any],
                   storno_zu: str | None = None) -> str:  # fmt: skip
    jahr = int(tag[:4])
    lfd = k.conn.execute(
        "SELECT COALESCE(MAX(lfd),0)+1 FROM ordi_rechnung WHERE jahr = ?", (jahr,)
    ).fetchone()[0]
    rid = ulid(k.uhr)
    k.conn.execute(
        "INSERT INTO ordi_rechnung (id, jahr, lfd, patient_id, datum, faellig_am, betrag_cent, inhalt_enc, storno_zu,"
        " erstellt_von, erstellt_am) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (rid, jahr, lfd, pid, tag, faellig, betrag, k.ver_stamm("ordi_rechnung", "inhalt_enc", rid, inhalt),
         storno_zu, s.benutzer_id, k.uhr.iso()),
    )  # fmt: skip
    return rid


def rechnung_erstellen(k: Kern, s: Sitzung, pid: str, kartei_ids: list[str]) -> str:
    team(s)
    if not kartei_ids:
        raise Problem(422, "keine_leistung", "Bitte mindestens eine Leistung auswählen")
    p = patienten.lesen(k, s, pid)
    e = einstellungen(k)
    namen = kuerzel(k)
    with Transaktion(k.conn):
        zeilen = []
        for kid in dict.fromkeys(kartei_ids):
            r = k.conn.execute(
                "SELECT * FROM ordi_kartei WHERE id = ? AND patient_id = ?", (kid, pid)
            ).fetchone()
            if r is None:
                raise nicht_gefunden("Karteizeile")
            if r["rechnung_id"] or r["storniert_am"] or r["ersetzt_durch"] or r["art"] != "leistung":
                raise Problem(409, "nicht_verrechenbar",
                              "Mindestens eine Leistung ist schon verrechnet oder wurde geändert, bitte neu laden")  # fmt: skip
            if r["quelle"] == "import":
                raise Problem(409, "aus_softdent", "Leistungen aus Softdent wurden schon dort verrechnet")
            if r["abrechnung"] != "P":
                raise Problem(422, "kassenleistung", "Kassenleistungen gehören nicht auf die Honorarnote")
            if r["betrag_cent"] <= 0:
                raise Problem(422, "preis_fehlt", "Bei mindestens einer Leistung fehlt der Preis")
            zeilen.append(kartei.zeile(k, r, namen))
        zeilen.sort(key=lambda z: (z["datum"], z["erstellt_am"]))
        tag = heute(k)
        inhalt = {
            "empfaenger": _empfaenger(p),
            "patient": f"{p['nachname']} {p['vorname']}".strip(), "geburtsdatum": p["geburtsdatum"], "svnr": p["svnr"],
            "positionen": [{f: z[f] for f in ("datum", "zahn", "flaechen", "code", "text", "begruendung", "betrag_cent")}
                           for z in zeilen],
            "praxis": {f: e[f] for f in ("praxis_name", "praxis_zusatz", "adresse", "telefon", "email", "uid",
                                          "iban", "bank", "rechnung_fusstext")},
        }  # fmt: skip
        rid = _neue_rechnung(
            k, s, pid, tag.isoformat(), (tag + timedelta(days=int(e["zahlungsziel_tage"]))).isoformat(),
            sum(z["betrag_cent"] for z in zeilen), inhalt,
        )  # fmt: skip
        for z in zeilen:
            k.conn.execute("UPDATE ordi_kartei SET rechnung_id = ? WHERE id = ?", (rid, z["id"]))
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "rechnung_erstellt", "rechnung", rid,
                       {"anzahl": len(zeilen)}, geraet_id=s.geraet_id)  # fmt: skip
    return rid


def _rechnung(k: Kern, rid: str) -> Any:
    r = k.conn.execute("SELECT * FROM ordi_rechnung WHERE id = ?", (rid,)).fetchone()
    if r is None:
        raise nicht_gefunden("Honorarnote")
    return r


def _bezahlt(k: Kern, rid: str) -> int:
    return int(k.conn.execute(
        "SELECT COALESCE(SUM(betrag_cent),0) FROM ordi_zahlung WHERE rechnung_id = ? AND storniert_am IS NULL",
        (rid,)).fetchone()[0])  # fmt: skip


def rechnung_stornieren(k: Kern, s: Sitzung, rid: str) -> str:
    """Gutschrift über den vollen Betrag; die Leistungen sind danach wieder verrechenbar."""
    team(s)
    with Transaktion(k.conn):
        r = _rechnung(k, rid)
        if (
            r["storno_zu"]
            or k.conn.execute("SELECT 1 FROM ordi_rechnung WHERE storno_zu = ?", (rid,)).fetchone()
        ):
            raise Problem(409, "schon_storniert", "Diese Honorarnote ist schon storniert")
        if _bezahlt(k, rid):
            raise Problem(409, "zahlung_vorhanden", "Zuerst die Zahlungen zu dieser Honorarnote stornieren")
        inhalt = json.loads(k.ent_stamm("ordi_rechnung", "inhalt_enc", rid, r["inhalt_enc"]) or "{}")
        inhalt["storno_zu_nr"] = nummer(r)
        tag = heute(k).isoformat()
        sid = _neue_rechnung(k, s, r["patient_id"], tag, tag, -r["betrag_cent"], inhalt, rid)
        k.conn.execute("UPDATE ordi_kartei SET rechnung_id = NULL WHERE rechnung_id = ?", (rid,))
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "rechnung_storniert", "rechnung", rid, geraet_id=s.geraet_id
        )
    return sid


def zahlung_buchen(k: Kern, s: Sitzung, pid: str, rid: str, art: str, betrag: int, tag: str | None) -> str:
    team(s)
    if art not in ZAHLARTEN:
        raise Problem(422, "zahlart_ungueltig", "Unbekannte Zahlungsart")
    zid = ulid(k.uhr)
    with Transaktion(k.conn):
        r = _rechnung(k, rid)
        if r["patient_id"] != pid:
            raise nicht_gefunden("Honorarnote")
        offen = _offen(k, r)
        if betrag <= 0 or betrag > offen:
            raise Problem(
                422, "betrag_ungueltig", f"Offen sind {euro(offen)}. Mehr kann nicht gebucht werden"
            )
        k.conn.execute(
            "INSERT INTO ordi_zahlung (id, patient_id, rechnung_id, datum, art, betrag_cent, erstellt_von, erstellt_am)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (zid, pid, rid, datum(tag, k), art, betrag, s.benutzer_id, k.uhr.iso()),
        )
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "zahlung_gebucht", "rechnung", rid, {"art": art},
                       geraet_id=s.geraet_id)  # fmt: skip
    return zid


def zahlung_stornieren(k: Kern, s: Sitzung, zid: str) -> None:
    team(s)
    with Transaktion(k.conn):
        n = k.conn.execute(
            "UPDATE ordi_zahlung SET storniert_am = ?, storniert_von = ? WHERE id = ? AND storniert_am IS NULL",
            (k.uhr.iso(), s.benutzer_id, zid),
        ).rowcount
        if n != 1:
            raise nicht_gefunden("Zahlung")
        audit.schreibe(
            k.conn, k.uhr, s.benutzer_id, "zahlung_storniert", "zahlung", zid, geraet_id=s.geraet_id
        )


def _offen(k: Kern, r: Any) -> int:
    if (
        r["storno_zu"]
        or k.conn.execute("SELECT 1 FROM ordi_rechnung WHERE storno_zu = ?", (r["id"],)).fetchone()
    ):
        return 0
    return int(r["betrag_cent"]) - _bezahlt(k, r["id"])


def _rechnung_dict(k: Kern, r: Any) -> dict[str, Any]:
    offen = _offen(k, r)
    storniert = k.conn.execute("SELECT 1 FROM ordi_rechnung WHERE storno_zu = ?", (r["id"],)).fetchone()
    if r["storno_zu"]:
        status = "Storno"
    elif storniert:
        status = "storniert"
    elif offen <= 0:
        status = "bezahlt"
    elif r["faellig_am"] < heute(k).isoformat():
        status = "überfällig"
    else:
        status = "offen"
    return {
        "id": r["id"], "nr": nummer(r), "datum": r["datum"], "faellig_am": r["faellig_am"],
        "betrag_cent": r["betrag_cent"], "offen_cent": offen, "status": status, "mahnstufe": r["mahnstufe"],
        "gemahnt_am": r["gemahnt_am"], "patient_id": r["patient_id"],
    }  # fmt: skip


def konto(k: Kern, s: Sitzung, pid: str) -> dict[str, Any]:
    """Finanz-Fach: Honorarnoten, Zahlungen und Saldo (negativ = Patient:in schuldet, wie in Softdent)."""
    team(s)
    rechnungen = [_rechnung_dict(k, r) for r in k.conn.execute(
        "SELECT * FROM ordi_rechnung WHERE patient_id = ? ORDER BY jahr DESC, lfd DESC", (pid,)).fetchall()]  # fmt: skip
    nummern = {r["id"]: r["nr"] for r in rechnungen}
    zahlungen = [
        {"id": z["id"], "datum": z["datum"], "art": z["art"], "betrag_cent": z["betrag_cent"],
         "rechnung_nr": nummern.get(z["rechnung_id"], ""), "storniert": bool(z["storniert_am"])}
        for z in k.conn.execute("SELECT * FROM ordi_zahlung WHERE patient_id = ? ORDER BY datum DESC, id DESC", (pid,))
    ]  # fmt: skip
    return {
        "rechnungen": rechnungen,
        "zahlungen": zahlungen,
        "saldo_cent": -sum(r["offen_cent"] for r in rechnungen),
    }


def offene_posten(k: Kern, s: Sitzung) -> list[dict[str, Any]]:
    team(s)
    alle = [
        _rechnung_dict(k, r)
        for r in k.conn.execute("SELECT * FROM ordi_rechnung ORDER BY faellig_am").fetchall()
    ]
    return [r for r in alle if r["offen_cent"] > 0]


def mahnen(k: Kern, s: Sitzung, rid: str) -> dict[str, Any]:
    team(s)
    with Transaktion(k.conn):
        r = _rechnung(k, rid)
        if _offen(k, r) <= 0 or r["faellig_am"] >= heute(k).isoformat():
            raise Problem(409, "nicht_faellig", "Diese Honorarnote ist nicht überfällig")
        if r["gemahnt_am"] == heute(k).isoformat():
            raise Problem(409, "schon_gemahnt", "Diese Honorarnote wurde heute schon gemahnt")
        k.conn.execute(
            "UPDATE ordi_rechnung SET mahnstufe = MIN(mahnstufe + 1, 3), gemahnt_am = ? WHERE id = ?",
            (heute(k).isoformat(), rid),
        )
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "gemahnt", "rechnung", rid, geraet_id=s.geraet_id)
    return _rechnung_dict(k, _rechnung(k, rid))


# ── Druck ────────────────────────────────────────────────────────────────
def euro(cent: int) -> str:
    ganz = f"{abs(cent) // 100:,}".replace(",", ".")
    return f"{'-' if cent < 0 else ''}{ganz},{abs(cent) % 100:02d} €"


def _tag(iso_datum: str) -> str:
    return date.fromisoformat(iso_datum).strftime("%d.%m.%Y") if iso_datum else ""


_CSS = """@page{size:A4;margin:20mm 18mm}body{font:10.5pt/1.45 'Segoe UI',Arial,sans-serif;color:#111;margin:0}
.kopf{display:flex;justify-content:space-between;border-bottom:1px solid #444;padding-bottom:8px;margin-bottom:28px}
.kopf b{font-size:15pt}.klein{font-size:9pt;color:#444}.rechts{text-align:right}h1{font-size:15pt;margin:30px 0 4px}
table{width:100%;border-collapse:collapse;margin:16px 0}th{text-align:left;border-bottom:1px solid #444;font-size:9pt}
th,td{padding:4px 8px 4px 0;vertical-align:top}td{border-bottom:1px solid #ddd}.z{text-align:right;white-space:nowrap;padding-right:0}
tr{break-inside:avoid}.summe td{border:0;border-top:1px solid #444;font-weight:600;font-size:12pt}
.unterschrift{margin-top:60px;display:flex;gap:60px}.unterschrift div{flex:1;border-top:1px solid #444;padding-top:4px;font-size:9pt}
@media screen{body{padding:28px 34px}}"""


def _seite(titel: str, praxis: dict[str, Any], empfaenger: list[str], koerper: str) -> str:
    h = html.escape
    adresse = "<br>".join(h(z) for z in str(praxis["adresse"]).splitlines())
    kontakt = " · ".join(h(str(x)) for x in (praxis["telefon"], praxis["email"]) if x)
    return (
        f"<!doctype html><html lang=de><meta charset=utf-8><title>{h(titel)}</title><style>{_CSS}</style><body>"
        f"<div class=kopf><div><b>{h(str(praxis['praxis_name']))}</b><br><span class=klein>"
        f"{h(str(praxis['praxis_zusatz']))}</span></div><div class='klein rechts'>{adresse}<br>{kontakt}"
        f"{'<br>UID ' + h(str(praxis['uid'])) if praxis['uid'] else ''}</div></div>"
        f"<div>{'<br>'.join(h(z) for z in empfaenger)}</div>{koerper}</body></html>"
    )


def _tabelle(positionen: list[dict[str, Any]], mit_datum: bool, summe: int) -> str:
    h = html.escape
    zeilen = "".join(
        f"<tr>{'<td>' + _tag(p['datum']) + '</td>' if mit_datum else ''}<td>{h(p['zahn'])} {h(p['flaechen'])}</td>"
        f"<td>{h(p['text'])}{'<br><span class=klein>' + h(p['begruendung']) + '</span>' if p.get('begruendung') else ''}</td>"
        f"<td class=z>{euro(p['betrag_cent'])}</td></tr>"
        for p in positionen
    )
    return (
        f"<table><tr>{'<th>Datum</th>' if mit_datum else ''}<th>Zahn</th><th>Leistung</th><th class=z>Honorar</th></tr>{zeilen}"
        f"<tr class=summe><td colspan={3 if mit_datum else 2}>Gesamt</td><td class=z>{euro(summe)}</td></tr></table>"
    )


def rechnung_html(k: Kern, s: Sitzung, rid: str, mahnung: bool = False) -> str:
    team(s)
    r = _rechnung(k, rid)
    i = json.loads(k.ent_stamm("ordi_rechnung", "inhalt_enc", rid, r["inhalt_enc"]) or "{}")
    h = html.escape
    p = i["praxis"]
    person = f"Patient:in: {h(i['patient'])}"
    if i["geburtsdatum"]:
        person += f", geb. {_tag(i['geburtsdatum'])}"
    if i["svnr"]:
        person += f", SVNR {h(i['svnr'])}"
    konto_ = f"IBAN {h(p['iban'])}" + (f", {h(p['bank'])}" if p["bank"] else "") if p["iban"] else ""
    if mahnung:
        titel = "Zahlungserinnerung" if r["mahnstufe"] <= 1 else f"{r['mahnstufe']}. Mahnung"
        koerper = (
            f"<h1>{titel}</h1><p>Honorarnote {nummer(r)} vom {_tag(r['datum'])}, fällig am {_tag(r['faellig_am'])}</p>"
            f"<p>{person}</p><p>Zu dieser Honorarnote ist noch ein Betrag von <b>{euro(_offen(k, r))}</b> offen. "
            f"Bitte überweisen Sie ihn in den nächsten Tagen. Falls sich Ihre Zahlung mit diesem Schreiben "
            f"überschnitten hat, betrachten Sie es bitte als gegenstandslos.</p><p>{konto_}<br>"
            f"Verwendungszweck: {nummer(r)}</p>"
        )
    else:
        storno = i.get("storno_zu_nr")
        titel = f"Storno {nummer(r)}" if storno else f"Honorarnote {nummer(r)}"
        pos = (
            [{**x, "betrag_cent": -x["betrag_cent"]} for x in i["positionen"]] if storno else i["positionen"]
        )
        ziel = (
            f"<p>Storno zur Honorarnote {h(storno)}.</p>"
            if storno
            else f"<p>Zahlbar bis {_tag(r['faellig_am'])}. {konto_}{'<br>Verwendungszweck: ' + nummer(r) if konto_ else ''}</p>"
        )
        koerper = (
            f"<h1>{titel}</h1><p>Datum: {_tag(r['datum'])}<br>{person}</p>{_tabelle(pos, True, r['betrag_cent'])}"
            f"{ziel}<p class=klein>{h(p['rechnung_fusstext'])}</p>"
        )
    with Transaktion(k.conn):
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "gedruckt", "rechnung", rid, geraet_id=s.geraet_id)
    return _seite(titel, p, i["empfaenger"], koerper)


def plan_html(k: Kern, s: Sitzung, pid: str, plan_id: str) -> str:
    team(s)
    plan = next((x for x in plaene.liste(k, s, pid) if x["id"] == plan_id), None)
    if plan is None:
        raise nicht_gefunden("Heilkostenplan")
    p = patienten.lesen(k, s, pid)
    h = html.escape
    koerper = (
        f"<h1>Heilkostenplan</h1><p>{h(plan['name'])} vom {_tag(plan['datum'])}<br>Patient:in: "
        f"{h(p['nachname'])} {h(p['vorname'])}{', geb. ' + _tag(p['geburtsdatum']) if p['geburtsdatum'] else ''}</p>"
        f"{_tabelle(plan['positionen'], False, plan['summe_cent'])}"
        "<p class=klein>Kostenvoranschlag. Änderungen, die sich während der Behandlung ergeben, werden vorher besprochen.</p>"
        "<div class=unterschrift><div>Ort, Datum</div><div>Unterschrift Patient:in</div></div>"
    )
    return _seite("Heilkostenplan", einstellungen(k), _empfaenger(p), koerper)
