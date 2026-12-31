"""Kalender und Warteliste. Termine liegen in der Chairside-Tabelle `termin`, damit das iPad im Raum
denselben Tagesplan zeigt; Terminart, Notiz und Wartestand ergänzt `ordi_termin`."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

from chairside import audit
from chairside.auth import WIEN, Sitzung
from chairside.db import Transaktion
from chairside.fehler import Problem, nicht_gefunden
from chairside.kern import Kern
from chairside.zeit import aus_iso, iso, ulid
from ordi import sms
from ordi.basis import einstellungen, heute, kuerzel, team
from ordi.patienten import Verzeichnis

STAENDE = ("geplant", "wartet", "behandlung", "fertig", "nicht_erschienen")


def arten(k: Kern) -> list[dict[str, Any]]:
    return [dict(r) for r in k.conn.execute("SELECT * FROM ordi_terminart WHERE aktiv = 1 ORDER BY sort")]


def _lokal(tag: date, t: time) -> datetime:
    return datetime.combine(tag, t, tzinfo=WIEN)


def _dict(k: Kern, t: Any, namen: dict[str, str], personen: dict[str, Any],
          lagen: dict[str, Any]) -> dict[str, Any]:  # fmt: skip
    p = personen.get(t["patient_id"] or "")
    b = k.conn.execute(
        "SELECT id, status FROM behandlung WHERE termin_id = ? ORDER BY erstellt_am DESC LIMIT 1", (t["id"],)
    ).fetchone()
    beginn, ende = aus_iso(t["beginn"]).astimezone(WIEN), aus_iso(t["ende"]).astimezone(WIEN)
    return {
        "id": t["id"], "datum": beginn.date().isoformat(), "von": beginn.strftime("%H:%M"),
        "bis": ende.strftime("%H:%M"), "raum_id": t["raum_id"], "behandler_id": t["behandler_id"],
        "behandler": namen.get(t["behandler_id"] or "", ""), "patient": p, "art_id": t["art_id"],
        "titel": k.ent_stamm("termin", "titel_enc", t["id"], t["titel_enc"]) or "",
        "notiz": k.ent_stamm("ordi_termin", "notiz_enc", t["id"], t["notiz_enc"]) or "",
        "stand": t["stand"] or "geplant", "angekommen_am": t["angekommen_am"],
        "behandlung": {"id": b["id"], "status": b["status"]} if b else None,
        "sms": lagen.get(t["id"]),
    }  # fmt: skip


_SQL = (
    "SELECT t.*, o.art_id, o.notiz_enc, o.stand, o.angekommen_am FROM termin t"
    " LEFT JOIN ordi_termin o ON o.termin_id = t.id WHERE t.storniert = 0"
)


def _personen(k: Kern, v: Verzeichnis) -> dict[str, Any]:
    return {
        r["patient_id"]: {"id": r["patient_id"], "nr": r["nr"], "name": f"{d['nachname']} {d['vorname']}".strip(),
                          "telefon": d["mobil"] or d["telefon"], "geburtsdatum": d["geburtsdatum"],
                          "warnhinweis": bool(d["warnhinweis"] or d["allergien"])}
        for r, d in v.alle(k)
    }  # fmt: skip


def zeitraum(k: Kern, s: Sitzung, v: Verzeichnis, von: date, bis: date) -> list[dict[str, Any]]:
    team(s)
    if not von <= bis <= von + timedelta(days=62):
        raise Problem(422, "zeitraum_ungueltig", "Der Zeitraum ist ungültig oder zu lang")
    namen, personen = kuerzel(k), _personen(k, v)
    ab, ende = _lokal(von, time()), _lokal(bis + timedelta(days=1), time())
    lagen = sms.lagen(k, v, ab, ende)
    return [_dict(k, t, namen, personen, lagen) for t in k.conn.execute(
        _SQL + " AND t.beginn >= ? AND t.beginn < ? ORDER BY t.beginn", (iso(ab), iso(ende))).fetchall()]  # fmt: skip


def von_patient(k: Kern, s: Sitzung, v: Verzeichnis, pid: str) -> list[dict[str, Any]]:
    team(s)
    namen, personen = kuerzel(k), _personen(k, v)
    zeilen = k.conn.execute(
        _SQL + " AND t.patient_id = ? ORDER BY t.beginn DESC LIMIT 200", (pid,)
    ).fetchall()
    lagen = sms.lagen(k, v, k.uhr.jetzt(), aus_iso(zeilen[0]["beginn"])) if zeilen else {}
    return [_dict(k, t, namen, personen, lagen) for t in zeilen]  # fmt: skip


def _zeiten(w: dict[str, Any]) -> tuple[datetime, datetime]:
    try:
        tag = date.fromisoformat(w["datum"])
        b, e = _lokal(tag, time.fromisoformat(w["von"])), _lokal(tag, time.fromisoformat(w["bis"]))
    except (ValueError, KeyError) as exc:
        raise Problem(422, "zeit_ungueltig", "Datum oder Uhrzeit ist ungültig") from exc
    if e <= b:
        raise Problem(422, "zeit_ungueltig", "Das Ende muss nach dem Beginn liegen")
    return b, e


def speichern(k: Kern, s: Sitzung, w: dict[str, Any], tid: str | None = None) -> str:
    """Neuer Termin oder Änderung/Verschieben. Ohne Patient:in ist es eine Sperre (Pause, Urlaub).
    Überschneidungen im selben Raum oder bei derselben Person werden nur mit `trotzdem` angenommen."""
    team(s)
    b, e = _zeiten(w)
    patient_id = w.get("patient_id") or None
    behandler_id = w.get("behandler_id") or None
    raum_id = w.get("raum_id")
    pruefen = [("raum", raum_id, "Raum")]
    if patient_id:
        pruefen.append(("patient", patient_id, "Patient:in"))
    if behandler_id:
        pruefen.append(("benutzer", behandler_id, "Behandler:in"))
    if w.get("art_id"):
        pruefen.append(("ordi_terminart", w["art_id"], "Terminart"))
    for tabelle, wert, was in pruefen:
        if not k.conn.execute(f"SELECT 1 FROM {tabelle} WHERE id = ?", (wert,)).fetchone():
            raise nicht_gefunden(was)
    with Transaktion(k.conn):
        alt = None
        if tid:
            alt = k.conn.execute("SELECT * FROM termin WHERE id = ? AND storniert = 0", (tid,)).fetchone()
            if alt is None:
                raise nicht_gefunden("Termin")
        if not w.get("trotzdem"):
            k_ = k.conn.execute(
                "SELECT raum_id, behandler_id, patient_id FROM termin WHERE storniert = 0 AND id != ? AND beginn < ?"
                " AND ende > ? AND (raum_id = ? OR (behandler_id IS NOT NULL AND behandler_id = ?)"
                " OR (patient_id IS NOT NULL AND patient_id = ?)) LIMIT 1",
                (tid or "", iso(e), iso(b), raum_id, behandler_id, patient_id),
            ).fetchone()
            if k_ is not None:
                was = (
                    "In diesem Raum" if k_["raum_id"] == raum_id
                    else "Für diese:n Behandler:in" if behandler_id and k_["behandler_id"] == behandler_id
                    else "Für diese:n Patient:in"
                )  # fmt: skip
                raise Problem(409, "ueberschneidung", f"{was} gibt es zu dieser Zeit schon einen Termin")
        titel = str(w.get("titel") or "").strip()[:200]
        if not titel and w.get("art_id"):
            titel = k.conn.execute("SELECT name FROM ordi_terminart WHERE id = ?", (w["art_id"],)).fetchone()[
                0
            ]
        neu = tid is None
        tid = tid or ulid(k.uhr)
        titel_enc = k.ver_stamm("termin", "titel_enc", tid, titel) if titel else None
        if neu:
            k.conn.execute(
                "INSERT INTO termin (id, externe_id, quelle, patient_id, raum_id, behandler_id, beginn, ende, titel_enc,"
                " synchronisiert_am) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (tid, tid, "ordi", patient_id, raum_id, behandler_id, iso(b), iso(e), titel_enc, k.uhr.iso()),
            )
        else:
            k.conn.execute(
                "UPDATE termin SET patient_id = ?, raum_id = ?, behandler_id = ?, beginn = ?, ende = ?, titel_enc = ?,"
                " synchronisiert_am = ? WHERE id = ?",
                (patient_id, raum_id, behandler_id, iso(b), iso(e), titel_enc, k.uhr.iso(), tid),
            )
        notiz = str(w.get("notiz") or "").strip()[:2000]
        k.conn.execute(
            "INSERT INTO ordi_termin (termin_id, art_id, notiz_enc) VALUES (?,?,?)"
            " ON CONFLICT(termin_id) DO UPDATE SET art_id = excluded.art_id, notiz_enc = excluded.notiz_enc",
            (tid, w.get("art_id") or None, k.ver_stamm("ordi_termin", "notiz_enc", tid, notiz) if notiz else None),
        )  # fmt: skip
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "termin_angelegt" if neu else "termin_geaendert", "termin", tid,
                       {"quelle": "ordi"}, geraet_id=s.geraet_id)  # fmt: skip
        for r in {raum_id, alt["raum_id"] if alt else raum_id}:
            k.ereignis(f"raum:{r}", "tagesplan_geaendert", {"raum_id": r})
    return tid


def stand_setzen(k: Kern, s: Sitzung, tid: str, stand: str) -> None:
    team(s)
    if stand not in STAENDE:
        raise Problem(422, "stand_ungueltig", "Unbekannter Wartestand")
    with Transaktion(k.conn):
        t = k.conn.execute("SELECT * FROM termin WHERE id = ? AND storniert = 0", (tid,)).fetchone()
        if t is None:
            raise nicht_gefunden("Termin")
        k.conn.execute(
            "INSERT INTO ordi_termin (termin_id, stand, angekommen_am) VALUES (?1,?2, CASE WHEN ?2='wartet' THEN ?3 END)"
            " ON CONFLICT(termin_id) DO UPDATE SET stand = ?2,"
            " angekommen_am = CASE WHEN ?2='wartet' THEN ?3 WHEN ?2='geplant' THEN NULL ELSE angekommen_am END",
            (tid, stand, k.uhr.iso()),
        )
        audit.schreibe(k.conn, k.uhr, s.benutzer_id, "termin_stand", "termin", tid, {"status": stand},
                       geraet_id=s.geraet_id)  # fmt: skip
        k.ereignis(f"raum:{t['raum_id']}", "tagesplan_geaendert", {"raum_id": t["raum_id"]})


def freie(k: Kern, s: Sitzung, dauer: int, ab: date | None, raum_id: str | None, behandler_id: str | None,
          wochentage: set[int], anzahl: int = 12) -> list[dict[str, Any]]:  # fmt: skip
    """Terminfinder: die nächsten freien Zeiten im Kalenderraster, höchstens zwei pro Tag und Raum."""
    team(s)
    if not 5 <= dauer <= 600:
        raise Problem(422, "dauer_ungueltig", "Die Dauer muss zwischen 5 und 600 Minuten liegen")
    e = einstellungen(k)
    schritt = timedelta(minutes=int(e["kalender_raster_min"]))
    auf, zu = time.fromisoformat(e["kalender_von"]), time.fromisoformat(e["kalender_bis"])
    raeume = [
        r["id"] for r in k.conn.execute("SELECT id FROM raum ORDER BY name") if raum_id in (None, "", r["id"])
    ]
    tag = max(ab or heute(k), heute(k))
    treffer: list[dict[str, Any]] = []
    for _ in range(120):
        if tag.weekday() in wochentage:
            belegt = [
                (aus_iso(t["beginn"]), aus_iso(t["ende"]), t["raum_id"], t["behandler_id"])
                for t in k.conn.execute(
                    "SELECT beginn, ende, raum_id, behandler_id FROM termin WHERE storniert = 0 AND beginn < ? AND ende > ?",
                    (iso(_lokal(tag, zu)), iso(_lokal(tag, auf))),
                )
            ]
            for raum in raeume:
                n, b = 0, _lokal(tag, auf)
                while n < 2 and b + timedelta(minutes=dauer) <= _lokal(tag, zu):
                    ende = b + timedelta(minutes=dauer)
                    if b >= k.uhr.jetzt() and not any(
                        x < ende and y > b and (r == raum or (behandler_id and p == behandler_id))
                        for x, y, r, p in belegt
                    ):
                        treffer.append({"datum": tag.isoformat(), "von": b.strftime("%H:%M"),
                                        "bis": ende.strftime("%H:%M"), "raum_id": raum})  # fmt: skip
                        n += 1
                        b = ende
                    else:
                        b += schritt
            if len(treffer) >= anzahl:
                break
        tag += timedelta(days=1)
    return treffer[:anzahl]
