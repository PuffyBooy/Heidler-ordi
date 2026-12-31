"""Vorschläge aus dem freigegebenen Gespräch: Befund ins Zahnschema, Heilkostenplan, Folgetermin.

Die Ableitung ist ein kleines, festes Regelwerk ohne Sprachmodell. Sie rät nicht: Passt nichts eindeutig,
bleibt das Feld leer und die Person wählt aus, oder es gibt keinen Vorschlag. In Akte und Kalender kommt nur,
was jemand anklickt (`annehmen`).
"""

from __future__ import annotations

import json
import logging
import re
from datetime import timedelta
from typing import Any

from chairside import audit, aufgaben
from chairside.auth import Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.fristen import termin_zeitraum
from chairside.kern import Kern
from chairside.normalisierung.fdi import finde_zaehne
from chairside.zeit import iso, ulid
from ordi import kartei, plaene, termine
from ordi.basis import chairside_an, rolle, team

log = logging.getLogger(__name__)
ROLLEN = {"befund": ("arzt",), "plan": ("arzt", "assistenz"), "termin": ("arzt", "assistenz", "verwaltung")}

# ── Regeln ───────────────────────────────────────────────────────────────
# „keine Karies“, „Verdacht auf …“, „Krone nötig“ sind kein festgestellter Zustand
_UNKLAR = re.compile(
    r"\b(kein\w*|nicht|ohne|verdacht\w*|v\.\s?a\.|fraglich\w*|eventuell|evtl|möglich\w*|vielleicht|nötig|notwendig"
    r"|empf\w+|geplant\w*|indiziert|soll\w*|würde\w*|braucht)\b", re.I)  # fmt: skip
_VERLOREN = re.compile(r"\b(fehl(t|end\w*)|verloren|(heraus|raus)?gefallen)\b", re.I)  # „Füllung fehlt“
# Reihenfolge = Vorrang, wenn mehreres zutrifft (undichte Füllung mit Karies → Karies)
_BEFUND = [(re.compile(m, re.I), code) for m, code in (
    (r"\bkaries\b|\bkariös", "karies"),
    (r"^(der\s+)?(zahn\s+)?(\d\d\s+)?(fehlt|fehlend)\b", "fehlt"),
    (r"\bretiniert|\bverlagert|\bimpaktiert", "retiniert"),
    (r"^(der\s+)?(zahn\s+)?(\d\d\s+)?(ist\s+)?(gelockert|locker|lockerung)", "gelockert"),
    (r"\bimplantat\b", "implantat"),
    (r"\bbrückenglied", "brueckenglied"),
    (r"(?<!klinische )\b(\w+-?)?krone\b", "krone"),
    (r"\bwurzel(gefüllt|behandelt|füllung)", "wurzel"),
    (r"\bveneer", "veneer"),
    (r"\b(in|on)lay", "inlay"),
    (r"\bkomposit", "komposit"),
    (r"füllung", "fuellung"),
)]  # fmt: skip
# Behandlung → mögliche Kürzel im Leistungskatalog. Bei mehreren wählt die Person.
_LEISTUNG = [(re.compile(m, re.I), codes) for m, codes in (
    (r"vollkeramik\w*kron\w*", ("VKK",)),
    (r"(verblend|metallkeramik)[\w-]*kron\w*", ("VMK",)),
    (r"(vollguss|gold)[\w-]*kron\w*", ("VGK",)),
    (r"teleskop\w*", ("Tele",)),
    (r"implantataufbau\w*", ("ImpA",)),
    (r"implantat\w*", ("Impl",)),
    (r"brückenglied\w*", ("BrG",)),
    (r"brücken?\b", ("VMK", "VKK", "BrG")),
    (r"\w*kronen?\b", ("VKK", "VMK", "VGK")),
    (r"komposit\w*", ("K1", "K2", "KM")),
    (r"\w*füllung(en)?\b(?<!wurzelfüllung)", ("K1", "K2", "KM", "F1", "F2", "FM")),
    (r"\bonlays?\b", ("Onl",)), (r"\binlays?\b", ("Inl",)), (r"\bveneers?\b", ("Ven",)),
    (r"wurzelspitzenresektion", ("WSR",)),
    (r"wurzel(behandlung|füllung|kanalbehandlung)", ("W1", "W2", "W3")),
    (r"(extraktion|zahnentfernung)", ("E", "OZ")),
    (r"sinuslift", ("SL",)), (r"(augmentation|knochenaufbau)", ("Aug",)),
    (r"\w*schiene\b", ("Schi",)), (r"bleaching", ("Bl",)), (r"mundhygiene", ("MHyg",)),
    (r"versiegelung", ("Vers",)), (r"teilprothese", ("TP",)), (r"(total|voll)prothese", ("TotP",)),
)]  # fmt: skip
_FLAECHENZAHL = {"K1": 1, "F1": 1, "K2": 2, "F2": 2}
_FERTIG = {  # Therapie-Typ → was damit schon gemacht ist
    "fuellung": {"K1", "F1", "Inl", "Onl"}, "wurzelbehandlung": {"W1"}, "extraktion": {"E"},
    "krone_praep": {"VKK", "VMK", "VGK", "Tele"}, "pzr": {"MHyg"},
}  # fmt: skip
_TERMINART = [(re.compile(m, re.I), art) for m, art in (
    (r"kontroll|recall|nachschau", "kontrolle"), (r"mundhygiene|zahnstein|zahnreinigung", "mundhygiene"),
    (r"extraktion|implantat|operation|nahtentf|nähte|wurzelspitz", "chirurgie"),
    (r"kron|brücke|abdruck|prothes|einsetz|anprobe|inlay|veneer", "prothetik"),
    (r"besprech|beratung|aufklärung", "besprechung"), (r"schmerz", "schmerz"),
)]  # fmt: skip


def _zahn(text: str) -> str:
    """Der eine genannte Zahn, sonst leer."""
    werte = {tuple(a.kandidaten) for a in finde_zaehne(text)}
    eindeutig = next(iter(werte)) if len(werte) == 1 else ()
    return eindeutig[0] if len(eindeutig) == 1 else ""


def _flaechen(f: Any) -> str:
    return "".join(x for x in f or [] if x in kartei.FLAECHEN)


def _befunde(inhalt: dict[str, Any], status: dict[tuple[str, str], str]) -> list[dict[str, Any]]:
    behandelt = {t.get("zahn_fdi") for t in inhalt.get("therapie") or [] if t.get("typ") in _FERTIG}
    erg: list[dict[str, Any]] = []
    for b in inhalt.get("befunde") or []:
        zahn, text = b.get("zahn_fdi") or "", str(b.get("beschreibung") or "")
        # Am selben Tag behandelt: der Befund ist erledigt, die Leistung zeichnet sich selbst ein
        if not zahn or zahn in behandelt or _UNKLAR.search(text):
            continue
        code = next((c for m, c in _BEFUND if m.search(text)), None)
        fl = _flaechen(b.get("flaechen"))
        if code is None:
            continue
        schon = (zahn, code) in status and set(fl) <= set(status[zahn, code])
        verloren = code != "fehlt" and _VERLOREN.search(text)
        if schon or verloren:
            continue
        erg.append({"zahn": zahn, "flaechen": fl, "code": code, "text": text})
    return erg


def _behandlungen_im(text: str) -> list[tuple[str, tuple[str, ...], str]]:
    """(Wort, mögliche Kürzel, Zahn) für jede genannte Behandlung, jede Textstelle zählt einmal."""
    erg = []
    for satz in re.split(r"[.;!?]\s", text):
        belegt: list[tuple[int, int]] = []
        for muster, codes in _LEISTUNG:
            for m in muster.finditer(satz):
                if any(m.start() < e and a < m.end() for a, e in belegt):
                    continue
                belegt.append((m.start(), m.end()))
                if not re.search(
                    r"\b(kein\w*|nicht|ohne|alte\w*|statt)\s+(\w+\s+)?$", satz[: m.start()], re.I
                ):
                    erg.append((m.start(), m.group(0), codes, _zahn(satz) or _zahn(text)))
    return [(w, c, z) for _, w, c, z in erg]


def _positionen(inhalt: dict[str, Any], katalog: dict[str, Any]) -> list[dict[str, Any]]:
    """Besprochen, aber noch nicht gemacht und nicht abgelehnt."""
    flaechen = {b.get("zahn_fdi"): _flaechen(b.get("flaechen")) for b in inhalt.get("befunde") or []}
    fertig = {
        (t.get("zahn_fdi") or "", c) for t in inhalt.get("therapie") or [] for c in _FERTIG.get(t["typ"], ())
    }
    fertig |= {("", c) for _, c in fertig}  # ohne Zahnangabe besprochen: gemeint ist, was heute gemacht wurde
    texte = [(a["text"], False) for a in inhalt.get("aufgaben") or [] if a.get("art") == "kostenvoranschlag"]
    for a in inhalt.get("aufklaerung") or []:
        if (a.get("zustimmung") or {}).get("ergebnis") == "abgelehnt":
            continue
        thema = str(a.get("thema") or "")
        texte.append((f"{thema}: {a.get('inhalt') or ''}", False))
        texte += [(f"{x.get('text')} ({thema})", True) for x in a.get("alternativen") or []]
    if zweck := (inhalt.get("folgetermin") or {}).get("zweck"):
        texte.append((zweck, False))
    erg: list[dict[str, Any]] = []
    for text, alternative in texte:
        for wort, codes, zahn in _behandlungen_im(text):
            if any((zahn, c) in fertig for c in codes):
                continue
            # Dieselbe Behandlung noch einmal genannt: zusammenführen, das Genauere gewinnt
            gleich = next((p for p in erg if set(p["codes"]) & set(codes) and (p["zahn"] == zahn or not p["zahn"] or not zahn)), None)  # fmt: skip
            if gleich:
                gleich["zahn"] = gleich["zahn"] or zahn
                gleich["codes"] = [c for c in gleich["codes"] if c in codes]
                continue
            # Zweite Möglichkeit am selben Zahn ist eine Alternative und nicht vorausgewählt
            alternative_ = alternative or any(zahn and p["zahn"] == zahn for p in erg)
            erg.append({"zahn": zahn, "codes": list(codes), "text": wort, "alternative": alternative_})
    for p in erg:
        fl = flaechen.get(p["zahn"], "") if p["zahn"] else ""
        p["codes"] = [c for c in p["codes"] if c in katalog]
        if fl:
            passend = [c for c in p["codes"] if min(len(fl), 3) == _FLAECHENZAHL.get(c, 3 if c in ("KM", "FM") else 0)]  # fmt: skip
            p["codes"] = passend or p["codes"]
        p["flaechen"] = fl if any(katalog[c]["flaechen"] for c in p["codes"]) else ""
    return erg


def _termine(k: Kern, b: Any, inhalt: dict[str, Any]) -> list[dict[str, Any]]:
    tag = aufgaben.behandlungstag(b)
    wunsch = [(f.get("wann"), f.get("zweck")) for f in [inhalt.get("folgetermin")] if f]
    offen = [a for a in inhalt.get("aufgaben") or [] if a.get("art") == "termin"]
    if not wunsch:
        wunsch = [(a.get("frist"), a.get("text")) for a in offen]
    arten = {r["id"]: r for r in termine.arten(k)}
    erg = []
    for wann, zweck in wunsch:
        art = next((a for m, a in _TERMINART if m.search(zweck or "")), "behandlung")
        if art not in arten:
            art = next((a for a in arten if a != "sperre"), "")
        zeitraum = termin_zeitraum(wann, tag)
        nr = [i for i, a in enumerate(inhalt.get("aufgaben") or [], 1) if a.get("art") == "termin" and (len(offen) == 1 or a.get("frist") == wann)]  # fmt: skip
        erg.append({
            "wann": wann or "", "zweck": zweck or "", "art_id": art, "dauer": arten[art]["dauer_min"] if art else 30,
            "von": zeitraum[0].isoformat() if zeitraum else None,
            "bis": zeitraum[1].isoformat() if zeitraum else None,
            "behandler_id": b["behandler_id"], "raum_id": b["raum_id"], "aufgabe_nr": nr[0] if len(nr) == 1 else None,
        })  # fmt: skip
    return erg


def _status_jetzt(k: Kern, pid: str) -> dict[tuple[str, str], str]:
    erg: dict[tuple[str, str], str] = {}
    for r in k.conn.execute(
        "SELECT * FROM ordi_kartei WHERE patient_id = ? AND art = 'status' AND storniert_am IS NULL"
        " AND ersetzt_durch IS NULL", (pid,)
    ).fetchall():  # fmt: skip
        i = kartei.inhalt_von(k, r)
        erg[i["zahn"], i["code"]] = erg.get((i["zahn"], i["code"]), "") + i["flaechen"]
    return erg


def anlegen(k: Kern, b: Any, inhalt: dict[str, Any]) -> int:
    """In der Transaktion der Übernahme in die Kartei. Ein Fehler hier hält die Kartei nie auf."""
    try:
        neu = [("befund", x) for x in _befunde(inhalt, _status_jetzt(k, b["patient_id"]))]
        katalog = {r["code"]: r for r in k.conn.execute("SELECT * FROM ordi_leistung WHERE aktiv = 1")}
        if positionen := _positionen(inhalt, katalog):
            neu.append(("plan", {"positionen": positionen}))
        neu += [("termin", x) for x in _termine(k, b, inhalt)]
    except Exception as exc:  # noqa: BLE001
        log.warning("vorschlag_fehler", extra={"behandlung_id": b["id"], "fehler_code": type(exc).__name__})
        return 0
    for art, x in neu:
        vid = ulid(k.uhr)
        k.conn.execute(
            "INSERT INTO ordi_vorschlag (id, behandlung_id, patient_id, art, datum, inhalt_enc, erstellt_am)"
            " VALUES (?,?,?,?,?,?,?)",
            (vid, b["id"], b["patient_id"], art, aufgaben.behandlungstag(b).isoformat(),
             k.ver_stamm("ordi_vorschlag", "inhalt_enc", vid, x), k.uhr.iso()),
        )  # fmt: skip
    return len(neu)


# ── Ansehen und entscheiden ──────────────────────────────────────────────
def liste(k: Kern, s: Sitzung, pid: str) -> list[dict[str, Any]]:
    team(s)
    if not chairside_an(k):
        return []
    return [
        {"id": r["id"], "art": r["art"], "datum": r["datum"], "darf": s.hat(*ROLLEN[r["art"]]),
         **json.loads(k.ent_stamm("ordi_vorschlag", "inhalt_enc", r["id"], r["inhalt_enc"]) or "{}")}
        for r in k.conn.execute(
            "SELECT * FROM ordi_vorschlag WHERE patient_id = ? AND status = 'offen' ORDER BY erstellt_am, rowid", (pid,)
        ).fetchall()
    ]  # fmt: skip


def je_patient(k: Kern) -> list[tuple[str, int]]:
    return [(r[0], r[1]) for r in k.conn.execute(
        "SELECT patient_id, COUNT(*) FROM ordi_vorschlag WHERE status = 'offen' GROUP BY patient_id ORDER BY MIN(erstellt_am)")]  # fmt: skip


def _offen(k: Kern, s: Sitzung, vid: str) -> Any:
    if not chairside_an(k):
        raise Problem(409, "chairside_aus", "Chairside ist in der Verwaltung ausgeschaltet")
    r = k.conn.execute("SELECT * FROM ordi_vorschlag WHERE id = ?", (vid,)).fetchone()
    if r is None:
        raise nicht_gefunden("Vorschlag")
    rolle(s, *ROLLEN[r["art"]])
    if r["status"] != "offen":
        raise Problem(409, "schon_erledigt", "Über diesen Vorschlag wurde schon entschieden")
    return r


def _entscheide(k: Kern, s: Sitzung, r: Any, status: str, ergebnis: str | None) -> None:
    k.conn.execute(
        "UPDATE ordi_vorschlag SET status = ?, ergebnis_id = ?, entschieden_von = ?, entschieden_am = ?,"
        " inhalt_enc = NULL WHERE id = ?", (status, ergebnis, s.benutzer_id, k.uhr.iso(), r["id"])
    )  # fmt: skip
    audit.schreibe(k.conn, k.uhr, s.benutzer_id, f"vorschlag_{status}", "vorschlag", r["id"], {"art": r["art"]},
                   geraet_id=s.geraet_id)  # fmt: skip


def annehmen(k: Kern, s: Sitzung, vid: str, status: dict[str, Any] | None, positionen: list[dict[str, Any]],
             termin: dict[str, Any] | None) -> str:  # fmt: skip
    """Übernimmt, was die Person bestätigt hat. Vorschlag und Eintrag gehen gemeinsam oder gar nicht."""
    with Transaktion(k.conn):
        r = _offen(k, s, vid)
        pid = r["patient_id"]
        if r["art"] == "befund" and status:
            zeile = {f: status.get(f, "") for f in ("zahn", "flaechen", "code")}
            erg = kartei.eintragen(k, s, pid, [{**zeile, "art": "status"}])[0]
        elif r["art"] == "plan" and positionen:
            d = r["datum"]
            erg = plaene.anlegen(k, s, pid, f"Aus Gespräch vom {d[8:]}.{d[5:7]}.{d[:4]}")
            plaene.positionen_dazu(k, s, erg, [{f: x.get(f, "") for f in ("zahn", "flaechen", "code")} for x in positionen])  # fmt: skip
        elif r["art"] == "termin" and termin:
            erg = termine.speichern(k, s, {**termin, "patient_id": pid})
            nr = json.loads(k.ent_stamm("ordi_vorschlag", "inhalt_enc", vid, r["inhalt_enc"]) or "{}").get("aufgabe_nr")  # fmt: skip
            a = k.conn.execute("SELECT id FROM aufgabe WHERE behandlung_id = ? AND nr = ? AND art = 'termin' AND status = 'offen'",
                               (r["behandlung_id"], nr)).fetchone()  # fmt: skip
            if a:
                aufgaben.setzen(k, s, a["id"], True)
        else:
            raise Problem(422, "angaben_fehlen", "Es fehlt, was übernommen werden soll")
        _entscheide(k, s, r, "angenommen", erg)
    return erg


def verwerfen(k: Kern, s: Sitzung, vid: str) -> None:
    with Transaktion(k.conn):
        _entscheide(k, s, _offen(k, s, vid), "verworfen", None)


def loeschlauf(k: Kern) -> int:
    """Nicht entschiedene Vorschläge verlieren ihren Inhalt mit derselben Frist wie das Gespräch."""
    grenze = iso(k.uhr.jetzt() - timedelta(days=k.e.server.frist_inhalte_tage))
    with Transaktion(k.conn):
        n = k.conn.execute(
            "UPDATE ordi_vorschlag SET status = 'abgelaufen', inhalt_enc = NULL, entschieden_am = ?"
            " WHERE status = 'offen' AND erstellt_am < ?", (k.uhr.iso(), grenze)
        ).rowcount  # fmt: skip
        if n:
            audit.schreibe(k.conn, k.uhr, "system:ordi", "vorschlaege_abgelaufen", "system", "loeschung", {"anzahl": n})  # fmt: skip
    return n
