// Demo im Browser, ohne Server: antwortet wie /api/ordi und /api/v1, nur mit erfundenen Daten im Arbeitsspeicher.
// Wird nur geladen, wenn index.html data-demo="1" trägt (siehe scripts/demo_bauen.py).
import { ApiFehler, alsDatum, isoTag, plusTage, euro, tag } from "./kern.js";

let D = null, nr = 0;
const id = () => `D${String(++nr).padStart(5, "0")}`;
const nein = (status, code, title, vorfall) => { throw new ApiFehler(status, { code, title, vorfall, nummer: D.fehlercodes.find((c) => c.schluessel === code)?.nummer }); };
const jetzt = () => new Date().toISOString();
const vorMin = (n) => new Date(Date.now() - n * 60000).toISOString();
const SITZUNG_MIN = 60; // wie sitzung_mac_min in chairside/config.py
const FELDER = ["nachname", "vorname", "titel", "anrede", "geburtsdatum", "svnr", "strasse", "plz", "ort", "land", "telefon", "mobil", "email", "versicherung", "versichert_bei", "zusatzversicherung", "beruf", "hausarzt", "zuweiser", "herkunft", "warnhinweis", "allergien", "medikamente", "erkrankungen", "notiz", "recall_am", "rechnung_an", "sms_einwilligung"];
const klon = (x) => structuredClone(x);
/** Wie Sammler.melden in ordi/fehler.py: gleiche Fehler zählen, die letzten 20 Vorfälle aufheben */
function sammle(schluessel, quelle, { typ = "", aufruf = "", spur = [], ort = spur.at(-1)?.replace(/:\d+/, "") ?? "", anzahl = 1, platz = "", zeit = jetzt() } = {}) {
  const c = D.fehlercodes.find((x) => x.schluessel === schluessel), vorfall = Array.from({ length: 6 }, () => "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 32)]).join("");
  let f = D.fehler.find((x) => [x.schluessel, x.quelle, x.typ, x.aufruf, x.ort].join() === [schluessel, quelle, typ, aufruf, ort].join());
  if (!f) D.fehler.push((f = { id: id(), schluessel, quelle, typ, aufruf, ort, version: "Demo", anzahl: 0, zuerst: zeit, status: "offen", wieder: false, nummer: c.nummer, stufe: c.stufe, titel: c.titel, hilfe: c.hilfe, vorfaelle: [] }));
  Object.assign(f, { spur, zuletzt: zeit, anzahl: f.anzahl + anzahl, wieder: f.wieder || f.status === "erledigt", status: "offen" });
  f.vorfaelle = [{ vorfall, zeitpunkt: zeit, platz }, ...f.vorfaelle].slice(0, 20);
  return vorfall;
}
const leistung = (code) => D.start.katalog.find((l) => l.code === code);

async function starte() {
  const g = await (await fetch("demo-daten.json")).json();
  const heute = isoTag(new Date());
  D = { ...g, heute, patienten: [], kartei: [], plaene: [], rechnungen: [], zahlungen: [], termine: [], paro: [], dokumente: [], codes: [], protokoll: [], sitzung: null, behandlungen: [], aufgaben: [], vorschlaege: [], woerter: [], einwilligungen: {}, fehler: [], sms: { zugang: true, test: null } };
  Object.assign(D.start, { version: "Demo", testmodus: true, heute, raeume: [{ id: "R1", name: "O1" }, { id: "R2", name: "O2" }, { id: "R3", name: "O3" }] });
  const U = (id_, kuerzel, anzeigename, rollen) => ({ id: id_, kuerzel, anzeigename, rollen, aktiv: true, pin: Object.fromEntries(g.pins)[kuerzel], fehl: 0, sperre: 0 });
  D.benutzer = [U("U1", "DR-A", "Dr. Platzhalter A", ["arzt"]), U("U2", "AS-B", "Assistenz Platzhalter B", ["assistenz", "verwaltung"]), U("U3", "ADMIN", "Verwaltungskonto", ["admin"])];
  D.geraete = ["Empfang", "Ordination 1", "Büro"].map((name, i) => ({ id: `G${i + 1}`, typ: "mac", name, zuletzt_gesehen: vorMin(i * 4), widerrufen: false }));
  D.geraete.push({ id: "G4", typ: "ipad", name: "iPad Raum 1", zuletzt_gesehen: vorMin(12), widerrufen: false });
  personenliste();
  sammle("sicherung_fehler", "hintergrund", { typ: "FileNotFoundError", spur: ["ordi/cli.py:178 sichern"], zeit: vorMin(3 * 1440) });
  sammle("server_nicht_erreichbar", "oberflaeche", { aufruf: "Bereich termine", anzahl: 3, platz: "Ordination 1", zeit: vorMin(190) });
  D.start.einstellungen.adresse = "Musterstraße 1\n0000 Musterort";
  Object.assign(D.start.einstellungen, { telefon: "01 000 00 00", sms: true });
  D.start.einstellungen.iban = "AT00 0000 0000 0000 0000";
  const P = (nachname, vorname, geburtsdatum, rest = {}) => { const p = { ...Object.fromEntries(FELDER.map((f) => [f, ""])), id: id(), nr: D.patienten.length + 1, stand: 1, archiviert: false, svnr_gueltig: null, nachname, vorname, geburtsdatum, versicherung: "Platzhalterkasse", ort: "Musterort", mobil: `0664 000 00 ${String(D.patienten.length + 1).padStart(2, "0")}`, sms_einwilligung: plusTage(heute, -30), ...rest }; D.patienten.push(p); return p.id; };
  const muster = P("Muster", "Anna", "1960-10-01", { allergien: "Platzhalter-Allergie", erkrankungen: "Platzhalter-Erkrankung A\nPlatzhalter-Erkrankung B", medikamente: "Platzhalter-Medikament", strasse: "Musterweg 1", plz: "0000", recall_am: plusTage(heute, 90) });
  const beispiel = P("Beispiel", "Bernd", "1984-03-12", { versicherung: "Privat", recall_am: plusTage(heute, -20) });
  const clara = P("Platzhalter", "Clara", "2015-07-30");
  const rest = [P("Erfunden", "Emil", "1972-05-05", { warnhinweis: "Demo-Warnhinweis" }), P("Demo", "Doris", "1991-11-23", { sms_einwilligung: "" }), P("Testmann", "Theo", "1955-02-14", { erkrankungen: "Platzhalter-Erkrankung C", recall_am: plusTage(heute, -3) }), P("Fiktiv", "Franziska", "2001-08-08", { mobil: "" }), P("Ohnename", "Otto", "1948-12-01")];
  const vor = (n) => plusTage(heute, -n);
  const status = (pid, zahn, code, flaechen = "") => zeile(pid, { art: "status", zahn, code, flaechen, datum: vor(400) });
  ["18", "28", "38", "48", "46"].forEach((z) => status(muster, z, "fehlt"));
  status(muster, "16", "krone"); status(muster, "36", "karies", "MO"); status(muster, "24", "fuellung", "MOD");
  const L = (pid, n, code, zahn = "", flaechen = "", begruendung = "") => zeile(pid, { code, zahn, flaechen, begruendung, datum: vor(n) });
  L(muster, 400, "Kon"); L(muster, 400, "Pan"); L(muster, 380, "Zst"); L(muster, 200, "W1", "11"); L(muster, 200, "K2", "25", "OD"); const mh = L(muster, 190, "MHyg"); L(muster, 30, "Kon", "", "", "36 beobachten");
  zeile(muster, { art: "plangelb", code: "K1", zahn: "13", flaechen: "V" });
  L(beispiel, 60, "K2", "14", "MO"); L(beispiel, 60, "A", "14"); L(rest[0], 0, "Rö", "21"); L(rest[0], 0, "K1", "21", "D"); L(rest[1], 0, "MHyg"); L(rest[2], 1, "E", "37");
  ["55", "65"].forEach((z) => status(clara, z, "fehlt")); status(clara, "74", "komposit", "O");
  const plan = neuerPlan(muster, "Implantat 46"); [["Impl", "46"], ["ImpA", "46"], ["VKK", "46"]].forEach(([code, zahn]) => position(plan, { code, zahn }));
  const plan2 = neuerPlan(muster, "Brücke 47 bis 45"); [["VMK", "47"], ["BrG", "46"], ["VMK", "45"]].forEach(([code, zahn]) => position(plan2, { code, zahn }));
  const r = rechnung(muster, [mh], vor(40)); r.faellig_am = vor(26);
  const montag = plusTage(heute, -((alsDatum(heute).getDay() + 6) % 7));
  const T = (n, raum_id, von, bis, art_id, pid, rest_ = {}) => D.termine.push({ id: id(), datum: n === null ? heute : plusTage(montag, n), von, bis, raum_id, behandler_id: "U1", art_id, patient_id: pid, titel: D.start.terminarten.find((a) => a.id === art_id).name, notiz: "", stand: "geplant", angekommen_am: null, seit: vorMin(14 * 1440), ...rest_ });
  const w = (alsDatum(heute).getDay() + 6) % 7;
  T(null, "R1", "08:00", "08:45", "behandlung", muster); T(null, "R1", "09:00", "09:30", "kontrolle", beispiel); T(null, "R2", "08:30", "09:30", "mundhygiene", rest[1], { stand: "wartet", angekommen_am: new Date(Date.now() - 7 * 60000).toISOString() });
  T(null, "R2", "10:00", "11:00", "chirurgie", rest[2]); T(null, "R1", "10:15", "11:00", "prothetik", rest[4]); T(null, "R3", "09:00", "09:15", "schmerz", rest[0], { stand: "behandlung", angekommen_am: jetzt() }); T(null, "R1", "12:00", "13:00", "sperre", null, { titel: "Mittagspause" }); T(null, "R3", "14:00", "14:30", "kontrolle", clara);
  for (let n = 0; n < 5; n++) if (n !== w) { T(n, "R1", "08:00", "08:30", "kontrolle", rest[n]); T(n, "R1", "09:00", "10:00", ["behandlung", "prothetik", "chirurgie"][n % 3], rest[(n + 2) % 5]); T(n, "R2", n % 2 ? "08:30" : "09:30", n % 2 ? "09:30" : "10:30", "mundhygiene", rest[(n + 3) % 5]); T(n, "R1", "12:00", "13:00", "sperre", null, { titel: "Mittagspause" }); }
  D.paro.push({ id: id(), patient_id: muster, datum: vor(200), zaehne: { 17: { st: [3, 2, 5, 3, 3, 5], blut: [false, false, true, false, false, true], lock: 0 }, 16: { st: [4, 2, 6, 3, 2, 4], blut: [false, false, true, false, false, false], lock: 1 }, 26: { st: [3, 2, 3, 3, 2, 4], blut: [false, false, false, false, false, true], lock: 0 }, 36: { st: [3, 3, 4, 3, 2, 3], blut: [false, false, true, false, false, false], lock: 0 } } });
  const P2 = (n, akteur, aktion) => D.protokoll.push({ zeitpunkt: vorMin(n), akteur, aktion });
  P2(95, "U2", "anmeldung_ok"); P2(93, "U2", "termin_stand"); P2(70, "U1", "anmeldung_ok"); P2(69, "U1", "akte_geoeffnet"); P2(66, "U1", "kartei_eingetragen"); P2(40, "U2", "rechnung_erstellt");
  D.einwilligungen[muster] = { id: id(), umfang: { aufnahme: true } };
}

// ── Fachlogik, so knapp wie möglich, mit denselben Grenzen wie am Server ─
function pruefe(w, art) {
  const flaechen = [...new Set((w.flaechen ?? "").toUpperCase())].join("");
  if (w.zahn && !/^([1-4][1-8]|[5-8][1-5])$/.test(w.zahn)) nein(422, "zahn_ungueltig", `Zahn ${w.zahn} gibt es im FDI-Schema nicht`);
  if (/[^MODBPLIVZ]/.test(flaechen)) nein(422, "flaechen_ungueltig", "Flächen: M, O, D, B, L, P, I, V, Z");
  let text = (w.text ?? "").trim();
  if (art === "text") { if (!text) nein(422, "text_fehlt", "Der Text ist leer"); } else if (art !== "status") {
    const l = leistung(w.code) ?? nein(422, "code_unbekannt", `Das Kürzel ${w.code} gibt es im Katalog nicht`);
    if (l.zahn && !w.zahn) nein(422, "zahn_fehlt", `${l.code} braucht einen Zahn`);
    if (l.flaechen && !flaechen && art === "leistung") nein(422, "flaechen_fehlen", `${l.code} braucht mindestens eine Fläche`);
    text ||= l.name;
  }
  return { zahn: w.zahn ?? "", flaechen, code: w.code ?? "", text, begruendung: w.begruendung ?? "" };
}
function zeile(pid, w) {
  const art = w.art ?? "leistung", l = leistung(w.code), a = art === "leistung";
  const z = { id: id(), patient_id: pid, art, datum: w.datum || D.heute, ...pruefe(w, art), abrechnung: a ? w.abrechnung ?? l.abrechnung : null, betrag_cent: a ? w.betrag_cent ?? l.preis_cent : 0, behandler_id: w.behandler_id ?? ichAlsArzt(), behandler: kuerzelVon(w.behandler_id ?? ichAlsArzt()), quelle: w.quelle ?? "manuell", behandlung_id: w.behandlung_id ?? null, rechnung_id: null, erstellt_von: wer()?.kuerzel ?? "DR-A", erstellt_am: jetzt(), storniert: false, ersetzt: false };
  D.kartei.push(z);
  return z.id;
}
function neuerPlan(pid, name) { const n = D.plaene.filter((p) => p.patient_id === pid).length + 1; const p = { id: id(), patient_id: pid, nr: n, datum: D.heute, status: "offen", name: name || `Variante ${n}`, positionen: [] }; D.plaene.push(p); return p; }
function position(p, w) { const x = pruefe(w, "plan"); const pos = { id: id(), ...x, betrag_cent: w.betrag_cent ?? leistung(w.code).preis_cent, erledigt: false }; p.positionen.push(pos); return pos.id; }
const rNr = () => { const j = D.heute.slice(0, 4); return `${j}-${String(D.rechnungen.length + 1).padStart(4, "0")}`; };
function rechnung(pid, ids, datum = D.heute) {
  const z = ids.map((i) => D.kartei.find((k) => k.id === i));
  if (!z.length) nein(422, "keine_leistung", "Bitte mindestens eine Leistung auswählen");
  const r = { id: id(), nr: rNr(), patient_id: pid, datum, faellig_am: plusTage(datum, D.start.einstellungen.zahlungsziel_tage), betrag_cent: z.reduce((s, k) => s + k.betrag_cent, 0), mahnstufe: 0, gemahnt_am: null, positionen: klon(z) };
  z.forEach((k) => { k.rechnung_id = r.id; });
  D.rechnungen.push(r);
  return r;
}
const offen = (r) => (r.storno || r.storniert ? 0 : r.betrag_cent - D.zahlungen.filter((z) => z.rechnung_id === r.id && !z.storniert).reduce((s, z) => s + z.betrag_cent, 0));
const alsRechnung = (r) => { const o = offen(r); return { ...r, offen_cent: o, status: r.storno ? "Storno" : r.storniert ? "storniert" : o <= 0 ? "bezahlt" : r.faellig_am < D.heute ? "überfällig" : "offen" }; };
const person = (pid) => D.patienten.find((p) => p.id === pid) ?? nein(404, "nicht_gefunden", "Nicht gefunden");
function personenliste() { D.start.personen = D.benutzer.filter((b) => b.aktiv).map((b) => ({ id: b.id, kuerzel: b.kuerzel, name: b.anzeigename, arzt: b.rollen.includes("arzt") })).sort((a, b) => a.kuerzel.localeCompare(b.kuerzel)); }
const wer = () => D.benutzer.find((b) => b.id === D.sitzung?.id);
const hat = (...rollen) => rollen.some((r) => wer().rollen.includes(r));
const kuerzelVon = (i) => D.benutzer.find((b) => b.id === i)?.kuerzel ?? "";
const benutzer = (i) => D.benutzer.find((b) => b.id === i) ?? nein(404, "nicht_gefunden", "Nicht gefunden");
const gesperrt = (b) => b.sperre > Date.now();
const notiere = (aktion, akteur = D.sitzung?.id ?? "system") => D.protokoll.push({ zeitpunkt: jetzt(), akteur, aktion });
function pinFormat(pin) {
  if (!/^\d{6}$/.test(pin)) nein(422, "pin_ungueltig", "Die PIN muss genau 6 Ziffern haben");
  if (new Set(pin).size === 1 || "0123456789".includes(pin) || "9876543210".includes(pin)) nein(422, "pin_zu_einfach", "Die PIN ist zu einfach (gleiche Ziffern oder Reihe)");
}
/** Zählt und sperrt wie chairside/auth.py: nach 5 Fehlversuchen 5 Minuten, nach 10 bis zum Entsperren. */
function pinPruefen(b, pin) {
  if (gesperrt(b)) nein(423, "gesperrt", "Zu viele Fehlversuche, Anmeldung gesperrt");
  if (b.pin === pin) { b.fehl = 0; b.sperre = 0; return true; }
  b.fehl++;
  b.sperre = b.fehl >= 10 ? Infinity : b.fehl % 5 === 0 ? Date.now() + 5 * 60000 : 0;
  notiere("anmeldung_fehler", b.id);
  return false;
}
function neuerCode(name, typ = "mac") {
  const zeichen = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", code = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => zeichen[x % 32]).join("");
  D.codes.push({ code, name, typ, bis: Date.now() + 10 * 60000 });
  return code;
}
const ichBin = (b) => ({ benutzer_id: b.id, kuerzel: b.kuerzel, anzeigename: b.anzeigename, rollen: b.rollen, geraet_id: D.sitzung.geraet, geraet_typ: "mac", raum_id: null });

// Wer was darf, wie am Server: der erste Treffer gilt, null = auch ohne Anmeldung, [] = alle Angemeldeten
const TEAM = ["arzt", "assistenz", "verwaltung"], BEHANDELN = ["arzt", "assistenz"], ADMIN = ["admin"];
const RECHTE = [
  [/ \/(demo\/|v1\/anmelden\/|v1\/geraete\/koppeln$)/, null],
  [/^GET \/(ordi\/start|v1\/ich|v1\/benutzer|v1\/system\/status|ordi\/fehlercodes)$|\/v1\/abmelden$|^POST \/ordi\/fehler$/, []],
  [/^PUT \/ordi\/einstellungen|\/ordi\/(umstieg|server|sms|fehler|test\/fehler|chairside\/offen)|^POST \/v1\/(benutzer|raeume)| \/v1\/(geraete|audit)/, ADMIN],
  [/^PUT \/ordi\/katalog/, ["admin", "arzt", "verwaltung"]],
  [/\/v1\/lernbausteine|^DELETE \/ordi\/dokumente|\/freigabe|\/antwort$|^PATCH \/v1\/behandlungen/, ["arzt"]],
  [/^(POST|PUT|DELETE) \/ordi\/(patienten\/\w+\/(kartei|paro)|kartei)|^(POST|PATCH|DELETE) \/ordi\/(patienten\/\w+\/plaene|plaene|planpositionen)|\/ordi\/test\/|\/v1\/behandlungen/, BEHANDELN],
  [/./, TEAM],
];
/** Was der Server ins Protokoll schreibt, hier nur die wichtigsten Aktionen */
const PROTOKOLL = [["GET", /\/akte$/, "akte_geoeffnet"], ["POST", /\/kartei$/, "kartei_eingetragen"], ["PUT", /\/ordi\/kartei\//, "kartei_geaendert"], ["DELETE", /\/ordi\/kartei\//, "kartei_geloescht"], ["PUT", /\/ordi\/patienten\/\w+$/, "stammdaten_geaendert"], ["POST", /\/ordi\/patienten$/, "patient_angelegt"], ["POST", /\/plaene$/, "plan_angelegt"], ["POST", /\/rechnungen$/, "rechnung_erstellt"], ["POST", /\/zahlungen$/, "zahlung_gebucht"], ["POST", /\/ordi\/termine$/, "termin_geaendert"], ["PUT", /\/ordi\/termine\//, "termin_geaendert"], ["PUT", /\/einstellungen$/, "einstellungen_geaendert"], ["PUT", /\/sms\/zugang$/, "sms_zugang_geaendert"], ["POST", /\/sms\/test$/, "sms_test"], ["PUT", /\/katalog\//, "katalog_geaendert"], ["POST", /\/freigabe$/, "freigabe_ok"], ["POST", /\/v1\/benutzer$/, "benutzer_angelegt"], ["POST", /\/pin-zuruecksetzen$/, "benutzer_pin_zurueckgesetzt"], ["POST", /\/entsperren$/, "benutzer_entsperrt"], ["POST", /\/deaktivieren$/, "benutzer_deaktiviert"], ["POST", /\/widerrufen$/, "geraet_widerrufen"], ["POST", /\/v1\/raeume$/, "raum_angelegt"]];
/** Wie faellig() und lagen() in ordi/sms.py. Verschickt wird nichts, was fällig war, gilt als gesendet. */
function smsLage(t, p) {
  const e = D.start.einstellungen, uhr = (d, m) => { const x = alsDatum(d); x.setMinutes(m); return x; };
  const beginn = uhr(t.datum, min(t.von)), jetzt_ = new Date();
  if (!e.sms) return null;
  let wann = new Date(beginn - e.sms_stunden * 3600000);
  const tag_ = isoTag(wann), abends = uhr(wann < uhr(tag_, min(e.sms_von)) ? plusTage(tag_, -1) : tag_, min(e.sms_bis) - 60);
  if (wann > abends) wann = abends;
  const grund = D.termine.some((x) => x !== t && x.patient_id === p.id && x.datum === t.datum && x.von < t.von) ? "weiterer" : !p.sms_einwilligung ? "ohne_einwilligung" : !/^(\+|0)[\d\s/().-]{8,}$/.test(p.mobil.trim()) ? "ohne_nummer" : new Date(t.seit) > wann ? "zu_kurz" : "";
  if (grund) return beginn > jetzt_ && t.stand === "geplant" ? { status: grund, zeit: null } : null;
  if (wann <= jetzt_) return { status: "gesendet", zeit: wann.toISOString() };
  return t.stand === "geplant" ? { status: "geplant", zeit: wann.toISOString() } : null;
}
const kurz = (p) => ({ ...p, telefon: p.mobil || p.telefon, warnhinweis: !!(p.warnhinweis || p.allergien || p.erkrankungen || p.medikamente) });
const alsTermin = (t) => { const p = D.patienten.find((x) => x.id === t.patient_id); return { ...t, behandler: kuerzelVon(t.behandler_id), patient: p ? { ...kurz(p), name: `${p.nachname} ${p.vorname}` } : null, behandlung: null, sms: p ? smsLage(t, p) : null }; };
const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), zeit = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function behandlung(bid) {
  const b = D.behandlungen.find((x) => x.id === bid) ?? nein(404, "nicht_gefunden", "Nicht gefunden");
  if (b.status === "nachlauf" && Date.now() - b.seit > 1200) b.status = "extraktion";
  if (b.status === "extraktion" && Date.now() - b.seit > 2600) b.status = "rueckfragen";
  return b;
}
const status = (b) => ({ id: b.id, status: b.status, patient_id: b.patient_id, erstellt_am: b.erstellt_am, offene_rueckfragen: b.status === "rueckfragen" ? b.fragen.filter((f) => !f.beantwortet).length : 0, hinweis: null });
/** Karteitext aus dem Entwurf, gleiche Reihenfolge wie chairside */
function karteitext(i) {
  const z = [], ort = (x) => `${x.zahn_fdi ?? "?"} ${x.flaechen.join("")}`.trim();
  if (i.kurzfassung) z.push(`Kurzfassung: ${i.kurzfassung.text}`);
  if (i.anlass) z.push(`Anlass: ${i.anlass.text}`);
  i.anamnese_aenderungen.forEach((x) => z.push(`Anamnese: ${x.text}`));
  i.befunde.forEach((x) => z.push(`Befund ${ort(x)}: ${x.beschreibung}`));
  i.therapie.forEach((x) => z.push(`Therapie ${ort(x)}: ${[x.beschreibung, x.material, x.anaesthesie && `Anästhesie ${[x.anaesthesie.art, x.anaesthesie.praeparat, x.anaesthesie.menge].filter(Boolean).join(" ")}`].filter(Boolean).join(", ")}`));
  i.aufklaerung.forEach((x) => { z.push(`Aufklärung ${x.thema}: ${x.inhalt}`); if (x.risiken.length) z.push(`  Risiken: ${x.risiken.map((r) => r.text).join("; ")}`); if (x.zustimmung) z.push(`  Entscheidung Patient:in: ${x.zustimmung.ergebnis}`); });
  if (i.folgetermin) z.push(`Folgetermin: ${[i.folgetermin.wann, i.folgetermin.zweck].filter(Boolean).join(", ")}`);
  return z.join("\n");
}
const entwurf = (b) => ({ behandlung_id: b.id, version: b.version, status: b.status, inhalt: b.inhalt, leistungen: b.leistungen, kartei_text: karteitext(b.inhalt) });

function druck(titel, p, positionen, summe, fuss, mitDatum = true) {
  const e = D.start.einstellungen, x = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang=de><meta charset=utf-8><title>${x(titel)}</title><style>${D.druck_css}</style><body><div class=kopf><div><b>${x(e.praxis_name)}</b><br><span class=klein>Demo mit erfundenen Daten</span></div><div class="klein rechts">${x(e.adresse).replace("\n", "<br>")}</div></div><div>${x(p.vorname)} ${x(p.nachname)}<br>${x(p.strasse)}<br>${x(p.plz)} ${x(p.ort)}</div><h1>${x(titel)}</h1><p>Datum: ${tag(D.heute)}<br>Patient:in: ${x(p.nachname)} ${x(p.vorname)}, geb. ${tag(p.geburtsdatum)}</p>${positionen ? `<table><tr>${mitDatum ? "<th>Datum</th>" : ""}<th>Zahn</th><th>Leistung</th><th class=z>Honorar</th></tr>${positionen.map((z) => `<tr>${mitDatum ? `<td>${tag(z.datum)}</td>` : ""}<td>${x(z.zahn)} ${x(z.flaechen)}</td><td>${x(z.text)}</td><td class=z>${euro(z.betrag_cent)} €</td></tr>`).join("")}<tr class=summe><td colspan=${mitDatum ? 3 : 2}>Gesamt</td><td class=z>${euro(summe)} €</td></tr></table>` : ""}<p>${x(fuss)}</p></body></html>`;
}

const KEIN_RECHT = () => nein(403, "rolle_fehlt", "Für diese Aktion fehlt die Berechtigung");
const DARF = { befund: ["arzt"], plan: BEHANDELN, termin: TEAM };
const NUR_SERVER = () => nein(409, "demo", "Das gibt es nur mit dem echten Server, nicht in der Demo");

// ── Routen: [Methode, Muster, Funktion(params, daten, query)] ────────────
const R = [
  // Nur Demo: Hilfen für Anmeldung und Rundgang
  ["GET", "/demo/pins", () => D.pins],
  ["GET", "/demo/kopplungscode", () => ({ code: neuerCode("Neuer Arbeitsplatz") })],
  ["POST", "/v1/geraete/koppeln", (_, w) => {
    const c = D.codes.find((x) => x.code === w.code && x.bis > Date.now()) ?? nein(403, "kopplungscode_ungueltig", "Kopplungscode ist ungültig, abgelaufen oder schon verwendet");
    if (c.typ === "ipad") nein(403, "kopplungscode_ungueltig", "Dieser Code ist für ein iPad mit der Chairside-App");
    D.codes = D.codes.filter((x) => x !== c);
    const g = { id: id(), typ: c.typ, name: c.name, zuletzt_gesehen: null, widerrufen: false };
    D.geraete.push(g); notiere("geraet_gekoppelt");
    return { geraet_id: g.id, name: g.name };
  }],
  ["GET", "/v1/anmelden/kacheln", (_, __, q) => { if (!D.geraete.some((g) => g.id === q.get("geraet_id") && !g.widerrufen)) nein(401, "geraet_unbekannt", "Gerät ist nicht gekoppelt oder wurde widerrufen"); return D.start.personen.map((p) => ({ kuerzel: p.kuerzel, anzeigename: p.name })); }],
  ["POST", "/v1/anmelden/pin", (_, w) => {
    const b = D.benutzer.find((x) => x.kuerzel === w.kuerzel && x.aktiv), g = D.geraete.find((x) => x.id === w.geraet_id);
    if (!b || !pinPruefen(b, w.pin)) nein(401, "anmeldung_fehlgeschlagen", "Kürzel oder PIN falsch");
    D.sitzung = { id: b.id, geraet: g.id, aktiv: Date.now() }; g.zuletzt_gesehen = jetzt(); notiere("anmeldung_ok");
    return { token: "demo", ...ichBin(b) };
  }],
  ["POST", "/v1/abmelden", () => { D.sitzung = null; return {}; }],
  ["GET", "/v1/ich", () => ichBin(wer())],
  ["GET", "/ordi/start", () => ({ ...D.start, offene_fehler: hat("admin") ? D.fehler.filter((f) => f.status === "offen").length : 0 })],
  ["PUT", "/ordi/einstellungen", (_, w) => { if (w.sms_text !== undefined && !["{datum}", "{uhrzeit}"].every((x) => w.sms_text.includes(x))) nein(422, "einstellung_ungueltig", "Der SMS-Text braucht {datum} und {uhrzeit}. Möglich sind noch {ordination} und {telefon}"); return Object.assign(D.start.einstellungen, w); }],
  ["PUT", "/ordi/katalog/:c", ([c], w) => { const l = leistung(c); if (l) Object.assign(l, w, w.preis_cent !== l.preis_cent && { preis_grundlage: "" }); else D.start.katalog.push({ code: c, sort: 999, ...w }); return D.start.katalog; }],
  ["GET", "/ordi/patienten", (_, __, q) => {
    const norm = (s) => s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss"), worte = norm(q.get("suche") ?? "").split(/\s+/).filter(Boolean);
    return D.patienten.filter((p) => (q.get("archiv") === "true" || !p.archiviert) && worte.every((w) => norm(`${p.nachname} ${p.vorname} ${p.ort}`).split(" ").some((n) => n.startsWith(w)) || w === String(p.nr) || (/\d/.test(w) && (tag(p.geburtsdatum).startsWith(w) || p.svnr.startsWith(w))))).map(kurz).sort((a, b) => (String(b.nr) === q.get("suche")) - (String(a.nr) === q.get("suche")) || a.nachname.localeCompare(b.nachname, "de"));
  }],
  ["POST", "/ordi/patienten", (_, w) => { if (!w.nachname?.trim()) nein(422, "name_fehlt", "Der Nachname fehlt"); const p = { ...Object.fromEntries(FELDER.map((f) => [f, ""])), id: id(), nr: D.patienten.length + 1, stand: 1, archiviert: false, svnr_gueltig: null, ...w }; D.patienten.push(p); return p; }],
  ["PUT", "/ordi/patienten/:p", ([p], w) => { const x = person(p); Object.assign(x, w.daten); x.stand++; return x; }],
  ["GET", "/ordi/patienten/:p/akte", ([p]) => {
    const r = D.rechnungen.filter((x) => x.patient_id === p).map(alsRechnung).reverse();
    return { patient: person(p), kartei: sortiert(p).filter((k) => !k.storniert && !k.ersetzt), plaene: D.plaene.filter((x) => x.patient_id === p).map((x) => ({ ...x, summe_cent: x.positionen.reduce((s, y) => s + y.betrag_cent, 0) })), konto: { rechnungen: r, zahlungen: D.zahlungen.filter((z) => z.patient_id === p).toReversed(), saldo_cent: -r.reduce((s, x) => s + x.offen_cent, 0) }, termine: D.termine.filter((t) => t.patient_id === p).map(alsTermin).sort((a, b) => (b.datum + b.von).localeCompare(a.datum + a.von)), paro: D.paro.filter((x) => x.patient_id === p).sort((a, b) => b.datum.localeCompare(a.datum)), dokumente: D.dokumente.filter((d) => d.patient_id === p), einwilligung: D.einwilligungen[p] ?? null, behandlungen: D.behandlungen.filter((b) => b.patient_id === p).map((b) => status(behandlung(b.id))).reverse(), chairside: D.start.einstellungen.chairside, vorschlaege: D.start.einstellungen.chairside ? D.vorschlaege.filter((v) => v.patient_id === p).map((v) => ({ ...v, darf: hat(...DARF[v.art]) })) : [] };
  }],
  ["GET", "/ordi/patienten/:p/kartei", ([p]) => sortiert(p)],
  ["POST", "/ordi/patienten/:p/kartei", ([p], w) => { w.zeilen.forEach((z) => pruefe(z, z.art ?? "leistung")); return { ids: w.zeilen.map((z) => zeile(p, z)) }; }],
  ["PUT", "/ordi/kartei/:k", ([k], w) => { const alt = aenderbar(k), neu = zeile(alt.patient_id, { ...alt, ...w, art: alt.art }); alt.ersetzt = true; return { id: neu }; }],
  ["DELETE", "/ordi/kartei/:k", ([k]) => { aenderbar(k).storniert = true; for (const p of D.plaene) for (const x of p.positionen) if (x.kartei_id === k) x.erledigt = false; return {}; }],
  ["GET", "/ordi/leistungsliste", (_, __, q) => D.kartei.filter((k) => ["leistung", "text"].includes(k.art) && !k.storniert && !k.ersetzt && k.datum >= q.get("von") && k.datum <= q.get("bis")).map((k) => ({ ...k, patient: kurz(person(k.patient_id)) }))],
  ["GET", "/ordi/recall", () => D.patienten.filter((p) => p.recall_am && p.recall_am <= D.heute).map(kurz)],
  ["POST", "/ordi/patienten/:p/plaene", ([p], w) => { const x = neuerPlan(p, w.name); if (w.kopie_von) D.plaene.find((y) => y.id === w.kopie_von).positionen.forEach((y) => position(x, y)); return { id: x.id }; }],
  ["PATCH", "/ordi/plaene/:p", ([p], w) => { const x = D.plaene.find((y) => y.id === p); if (w.loeschen) D.plaene.splice(D.plaene.indexOf(x), 1); else Object.assign(x, w); return {}; }],
  ["POST", "/ordi/plaene/:p/positionen", ([p], w) => ({ ids: w.zeilen.map((z) => position(D.plaene.find((y) => y.id === p), z)) })],
  ["DELETE", "/ordi/planpositionen/:x", ([x]) => { for (const p of D.plaene) p.positionen = p.positionen.filter((y) => y.id !== x); return {}; }],
  ["POST", "/ordi/planpositionen/:x/kartei", ([x]) => { const p = D.plaene.find((y) => y.positionen.some((z) => z.id === x)), pos = p.positionen.find((z) => z.id === x); const l = leistung(pos.code); if (l.flaechen && !pos.flaechen) nein(422, "flaechen_fehlen", `${l.code} braucht mindestens eine Fläche`); pos.kartei_id = zeile(p.patient_id, { ...pos, quelle: "plan" }); pos.erledigt = true; if (p.positionen.every((z) => z.erledigt)) p.status = "erledigt"; return { id: pos.kartei_id }; }],
  ["GET", "/ordi/patienten/:p/plaene/:x/druck", ([p, x]) => { const y = D.plaene.find((z) => z.id === x); return druck(`Heilkostenplan ${y.name}`, person(p), y.positionen, y.positionen.reduce((s, z) => s + z.betrag_cent, 0), "Kostenvoranschlag.", false); }],
  ["POST", "/ordi/patienten/:p/rechnungen", ([p], w) => ({ id: rechnung(p, w.kartei_ids).id })],
  ["POST", "/ordi/rechnungen/:r/storno", ([r]) => { const x = D.rechnungen.find((y) => y.id === r); if (D.zahlungen.some((z) => z.rechnung_id === r && !z.storniert)) nein(409, "zahlung_vorhanden", "Zuerst die Zahlungen zu dieser Honorarnote stornieren"); x.storniert = true; D.kartei.forEach((k) => { if (k.rechnung_id === r) k.rechnung_id = null; }); const s = { ...x, id: id(), nr: rNr(), storno: true, storniert: false, datum: D.heute, betrag_cent: -x.betrag_cent, positionen: x.positionen.map((z) => ({ ...z, betrag_cent: -z.betrag_cent })) }; D.rechnungen.push(s); return { id: s.id }; }],
  ["POST", "/ordi/rechnungen/:r/mahnen", ([r]) => { const x = D.rechnungen.find((y) => y.id === r); x.mahnstufe++; x.gemahnt_am = D.heute; return alsRechnung(x); }],
  ["GET", "/ordi/rechnungen/:r/druck", ([r], _, q) => { const x = D.rechnungen.find((y) => y.id === r), p = person(x.patient_id); return q.get("mahnung") ? druck("Zahlungserinnerung", p, null, 0, `Zur Honorarnote ${x.nr} vom ${tag(x.datum)} sind noch ${euro(offen(x))} € offen. Bitte überweisen Sie den Betrag in den nächsten Tagen.`) : druck(`${x.storno ? "Storno" : "Honorarnote"} ${x.nr}`, p, x.positionen, x.betrag_cent, x.storno ? "" : `Zahlbar bis ${tag(x.faellig_am)}.`); }],
  ["POST", "/ordi/patienten/:p/zahlungen", ([p], w) => { const r = D.rechnungen.find((y) => y.id === w.rechnung_id); if (w.betrag_cent <= 0 || w.betrag_cent > offen(r)) nein(422, "betrag_ungueltig", `Offen sind ${euro(offen(r))} €. Mehr kann nicht gebucht werden`); const z = { id: id(), patient_id: p, ...w, datum: w.datum || D.heute, rechnung_nr: r.nr, storniert: false }; D.zahlungen.push(z); return { id: z.id }; }],
  ["POST", "/ordi/zahlungen/:z/storno", ([z]) => { D.zahlungen.find((x) => x.id === z).storniert = true; return {}; }],
  ["GET", "/ordi/offene-posten", () => D.rechnungen.map(alsRechnung).filter((r) => r.offen_cent > 0).map((r) => ({ ...r, patient: kurz(person(r.patient_id)) }))],
  ["GET", "/ordi/termine", (_, __, q) => D.termine.filter((t) => t.datum >= q.get("von") && t.datum <= q.get("bis")).map(alsTermin).sort((a, b) => a.von.localeCompare(b.von))],
  ["POST", "/ordi/termine", (_, w) => termin(w)],
  ["PUT", "/ordi/termine/:t", ([t], w) => termin(w, t)],
  ["POST", "/ordi/termine/:t/stand", ([t], w) => { const x = D.termine.find((y) => y.id === t); x.stand = w.stand; if (w.stand === "wartet") x.angekommen_am = jetzt(); return {}; }],
  ["POST", "/v1/termine/:t/stornieren", ([t]) => { D.termine = D.termine.filter((x) => x.id !== t); return {}; }],
  ["GET", "/ordi/freie-termine", (_, __, q) => {
    const e = D.start.einstellungen, erg = [], dauer = Number(q.get("dauer")), j = new Date();
    for (let i = 0, d = q.get("ab") > D.heute ? q.get("ab") : D.heute; i < 60 && erg.length < 12; i++, d = plusTage(d, 1)) {
      if (!q.get("tage").includes(String((alsDatum(d).getDay() + 6) % 7))) continue;
      for (const r of D.start.raeume.filter((x) => !q.get("raum_id") || x.id === q.get("raum_id"))) for (let m = min(e.kalender_von), n = 0; m + dauer <= min(e.kalender_bis) && n < 2; m += e.kalender_raster_min) {
        if (d === D.heute && m < j.getHours() * 60 + j.getMinutes()) continue;
        if (D.termine.some((t) => t.datum === d && min(t.von) < m + dauer && min(t.bis) > m && (t.raum_id === r.id || (q.get("behandler_id") && t.behandler_id === q.get("behandler_id"))))) continue;
        erg.push({ datum: d, von: zeit(m), bis: zeit(m + dauer), raum_id: r.id }); n++; m += dauer - e.kalender_raster_min;
      }
    }
    return erg.slice(0, 12);
  }],
  ["PUT", "/ordi/patienten/:p/paro", ([p], w) => { D.paro = D.paro.filter((x) => x.patient_id !== p || x.datum !== D.heute); D.paro.push({ id: id(), patient_id: p, datum: D.heute, zaehne: klon(w.zaehne) }); return []; }],
  ["POST", "/ordi/patienten/:p/dokumente", ([p], f) => { const d = f.get("datei"); D.dokumente.push({ id: id(), patient_id: p, datum: D.heute, name: d.name, kategorie: f.get("kategorie"), typ: d.type, groesse: d.size, datei: d }); return {}; }],
  ["GET", "/ordi/dokumente/:d", ([d]) => D.dokumente.find((x) => x.id === d).datei],
  ["DELETE", "/ordi/dokumente/:d", ([d]) => { D.dokumente = D.dokumente.filter((x) => x.id !== d); return {}; }],
  // Chairside
  ["POST", "/v1/patienten/:p/einwilligungen", ([p]) => (D.einwilligungen[p] = { id: id(), umfang: { aufnahme: true } })],
  ["POST", "/v1/einwilligungen/:e/widerruf", ([e]) => { for (const [p, x] of Object.entries(D.einwilligungen)) if (x.id === e) { delete D.einwilligungen[p]; D.behandlungen.forEach((b) => { if (b.patient_id === p && b.status !== "abgeschlossen") b.status = "abgebrochen"; }); } return {}; }],
  ["POST", "/ordi/test/beispiel", (_, w) => { if (!D.start.einstellungen.chairside) nein(409, "chairside_aus", "Chairside ist in der Verwaltung ausgeschaltet"); const t = D.termine.find((x) => x.id === w.termin_id); if (!D.einwilligungen[t.patient_id]) nein(409, "einwilligung_fehlt", "Keine gültige Einwilligung zur Aufnahme"); const b = { id: id(), patient_id: t.patient_id, status: "nachlauf", seit: Date.now(), erstellt_am: jetzt(), version: 1, inhalt: klon(D.entwurf.inhalt), leistungen: klon(D.entwurf.leistungen), fragen: klon(D.fragen) }; D.behandlungen.push(b); return status(b); }],
  ["GET", "/v1/behandlungen/:b", ([b]) => status(behandlung(b))],
  ["POST", "/v1/behandlungen/:b/abbrechen", ([b]) => { behandlung(b).status = "abgebrochen"; return {}; }],
  ["GET", "/v1/behandlungen/:b/entwurf", ([b]) => entwurf(behandlung(b))],
  ["PATCH", "/v1/behandlungen/:b/entwurf", ([b], ops) => { const x = behandlung(b); for (const o of ops) { const teile = o.path.split("/").slice(1), letzter = teile.pop(); const ziel = teile.reduce((y, t) => y[t], x.inhalt); if (o.value === null && ["text", "beschreibung", "inhalt"].includes(letzter)) nein(422, "entwurf_ungueltig", "Dieses Feld darf nicht leer sein"); ziel[letzter] = o.value; } x.version++; return entwurf(x); }],
  ["PATCH", "/v1/behandlungen/:b/leistungen/:l", ([b, l], w) => { const x = behandlung(b); x.leistungen.find((y) => y.id === l).status = w.status; return entwurf(x); }],
  ["GET", "/v1/behandlungen/:b/rueckfragen", ([b]) => behandlung(b).fragen],
  ["GET", "/v1/behandlungen/:b/transkript", () => D.transkript],
  ["POST", "/v1/behandlungen/:b/rueckfragen/:r/antwort", ([b, r], w) => {
    const x = behandlung(b), f = x.fragen.find((y) => y.id === r), m = f.feld.match(/^(\w+)\[(\d+)\]$/);
    if (f.typ === "zahn_unklar" && ["vorschlag", "freitext"].includes(w.art)) { if (!/^([1-4][1-8]|[5-8][1-5])$/.test(w.wert)) nein(422, "zahn_ungueltig", "Zahnnummer nach FDI angeben, z. B. 36"); x.inhalt[m[1]][m[2]].zahn_fdi = w.wert; x.version++; }
    if (w.art === "nicht_dokumentieren" && m) { x.inhalt[m[1]].splice(Number(m[2]), 1); x.version++; }
    Object.assign(f, { beantwortet: true, antwort_art: w.art, antwort: w.wert });
    if (x.fragen.every((y) => y.beantwortet)) x.status = "bereit";
    return { rueckfragen: x.fragen, status: status(x) };
  }],
  ["POST", "/v1/behandlungen/:b/freigabe/challenge", ([b]) => ({ challenge: "demo", entwurf_version: behandlung(b).version })],
  ["POST", "/v1/behandlungen/:b/freigabe", ([b], w) => {
    if (!pinPruefen(wer(), w.pin)) nein(401, "pin_falsch", D.pins.some(([k, p]) => k === wer().kuerzel && p === wer().pin) ? `PIN falsch. In der Demo gilt ${wer().pin}` : "PIN falsch");
    const x = behandlung(b);
    zeile(x.patient_id, { art: "text", text: karteitext(x.inhalt), quelle: "chairside", behandlung_id: x.id });
    for (const l of x.leistungen.filter((y) => y.status !== "gestrichen")) {
      const k = D.start.katalog.find((y) => y.chairside === l.position), n = Number(l.quelle_pfad.match(/\d+/)?.[0] ?? 0);
      if (k) zeile(x.patient_id, { code: k.code, zahn: l.zahn_fdi, flaechen: k.flaechen ? x.inhalt.therapie[n].flaechen.join("") : "", quelle: "chairside", behandlung_id: x.id });
    }
    for (const a of x.inhalt.aufgaben) D.aufgaben.push({ id: id(), art: a.art, text: a.text, frist: a.frist, status: "offen", patient: { id: x.patient_id, anzeigename: `${person(x.patient_id).nachname} ${person(x.patient_id).vorname}` } });
    // Regeln laufen nur am Server; hier dieselben Vorschläge, einmal beim Bauen der Demo abgeleitet
    D.vorschlaege.push(...D.vorlage.map(({ tage, ...v }) => ({ ...klon(v), id: id(), patient_id: x.patient_id, datum: D.heute, ...(v.art === "termin" ? { behandler_id: "U1", von: plusTage(D.heute, tage), bis: plusTage(D.heute, tage) } : {}) })));
    x.status = "abgeschlossen";
    return { status: status(x) };
  }],
  ["GET", "/ordi/chairside", () => ({ offen: D.behandlungen.map((b) => behandlung(b.id)).filter((b) => !["abgebrochen", "abgeschlossen"].includes(b.status)).map((b) => ({ ...status(b), patient: person(b.patient_id), behandler: "DR-A" })), uebernahme_fehler: [], vorschlaege: [...new Set(D.vorschlaege.map((v) => v.patient_id))].map((p) => ({ patient: person(p), anzahl: D.vorschlaege.filter((v) => v.patient_id === p).length })) })],
  ["GET", "/ordi/chairside/offen", () => ({ entwuerfe: D.behandlungen.filter((b) => !["abgebrochen", "abgeschlossen"].includes(b.status)).length, vorschlaege: D.vorschlaege.length, aufgaben: D.aufgaben.filter((a) => a.status === "offen").length })],
  ["POST", "/ordi/vorschlaege/:v/annehmen", ([v], w) => {
    const x = D.vorschlaege.find((y) => y.id === v) ?? nein(409, "schon_erledigt", "Über diesen Vorschlag wurde schon entschieden"), p = x.patient_id;
    if (!hat(...DARF[x.art])) KEIN_RECHT();
    if (x.art === "befund") { if (!w.status.zahn) nein(422, "status_ungueltig", "Zahnstatus braucht einen Zahn und einen bekannten Befund"); zeile(p, { ...w.status, art: "status" }); }
    if (x.art === "plan") { w.positionen.forEach((y) => pruefe(y, "plan")); const plan = neuerPlan(p, `Aus Gespräch vom ${tag(x.datum)}`); w.positionen.forEach((y) => position(plan, y)); }
    if (x.art === "termin") { termin({ titel: D.start.terminarten.find((a) => a.id === w.termin.art_id).name, ...w.termin, patient_id: p }); D.aufgaben.filter((a) => a.art === "termin" && a.patient.id === p).forEach((a) => { a.status = "erledigt"; }); }
    D.vorschlaege = D.vorschlaege.filter((y) => y !== x);
    return {};
  }],
  ["POST", "/ordi/vorschlaege/:v/verwerfen", ([v]) => { D.vorschlaege = D.vorschlaege.filter((y) => y.id !== v); return {}; }],
  ["GET", "/v1/aufgaben", () => D.aufgaben],
  ["POST", "/v1/aufgaben/:a/erledigt", ([a], w) => { D.aufgaben.find((x) => x.id === a).status = w.erledigt ? "erledigt" : "offen"; return {}; }],
  ["GET", "/v1/lernbausteine", () => D.woerter],
  ["POST", "/v1/lernbausteine", (_, w) => { D.woerter.push({ id: id(), wort: w.wort, status: "aktiv" }); return {}; }],
  ["POST", "/v1/lernbausteine/:l/entscheiden", ([l]) => { D.woerter = D.woerter.filter((x) => x.id !== l); return {}; }],
  // Umstieg: feste Beispielantwort, damit der Ablauf sichtbar ist
  ["GET", "/ordi/umstieg", () => ({ aerzte: 1, leistung: 0, ohne_preis: D.start.katalog.filter((l) => l.aktiv && l.abrechnung === "P" && !l.preis_cent).length, patient: 0, kartei: 0, termin: 0, dokument: 0, zuletzt: null, ...D.umstieg })],
  ["POST", "/ordi/umstieg/dateien", (_, f) => {
    if (!f.getAll("dateien").every((d) => ["Patienten.csv", "Kartei.csv", "Termine.csv"].includes(d.name) && d.size < 40)) nein(409, "demo", "Eigene Dateien liest nur der echte Server. In der Demo bitte die Beispiellisten verwenden");
    const x = { fehlt: "", geaendert: 0, gleich: 0, entfallen: 0, hinweise: [], fehler: [], fehler_anzahl: 0 }, z = (...n) => Object.fromEntries(n.map((f_, i) => [f_, i]));
    const alle = {
      "Patienten.csv": { ...x, art: "patient", neu: 2, zeilen: 2, spalten: ["PatNr", "Nachname", "Vorname", "Geb.Datum", "Mobil"], zuordnung: z("nr", "nachname", "vorname", "geburtsdatum", "mobil"), beispiel: [["501", "Softdent", "Sabine", "12.04.1968", ""], ["502", "Übernahme", "Udo", "03.09.1980", ""]] },
      "Kartei.csv": { ...x, art: "kartei", neu: 4, zeilen: 5, fehler_anzahl: 1, fehler: ["Zeile 6: Patientennummer 999 wurde noch nicht übernommen"], hinweise: ["Kürzel, die im Leistungskatalog fehlen: XY9. Diese Zeilen kommen als Text. Mit der Leistungsliste dazu werden daraus Leistungen."], spalten: ["PatNr", "Datum", "Zahn", "Fläche", "Code", "Behandlung", "Honorar"], zuordnung: z("nr", "datum", "zahn", "flaechen", "code", "text", "betrag"), beispiel: [["501", "05.03.2024", "36", "MO", "K2", "Füllung", "130,00"], ["501", "05.03.2024", "", "", "XY9", "Sonderleistung", "10,00"]] },
      "Termine.csv": { ...x, art: "termin", neu: 1, zeilen: 1, spalten: ["PatNr", "Datum", "Von", "Bis", "Raum"], zuordnung: z("nr", "datum", "von", "bis", "raum"), beispiel: [["502", tag(plusTage(D.heute, 1)), "15:00", "15:30", "O1"]] },
    };
    const dateien = f.getAll("dateien").map((d) => ({ datei: d.name, ...alle[d.name] })).sort((a, b) => Object.keys(alle).indexOf(a.datei) - Object.keys(alle).indexOf(b.datei));
    if (D.umstieg) for (const d of dateien) { d.gleich = d.neu; d.neu = 0; } else if (f.get("probe") === "false") {
      const neu = (nr_, nachname, vorname, geburtsdatum) => { const p = { ...Object.fromEntries(FELDER.map((x_) => [x_, ""])), id: id(), nr: nr_, stand: 1, archiviert: false, svnr_gueltig: null, nachname, vorname, geburtsdatum }; D.patienten.push(p); return p.id; };
      const a = neu(501, "Softdent", "Sabine", "1968-04-12"), b = neu(502, "Übernahme", "Udo", "1980-09-03"), alt = { quelle: "import", datum: "2024-03-05" };
      zeile(a, { ...alt, code: "K2", zahn: "36", flaechen: "MO", betrag_cent: 13000 }); zeile(a, { ...alt, art: "text", text: "XY9 · Sonderleistung · Honorar 10,00" }); zeile(b, { ...alt, code: "W1", zahn: "11", betrag_cent: 0 }); zeile(b, { ...alt, code: "Kon", betrag_cent: 5000 });
      termin({ datum: plusTage(D.heute, 1), von: "15:00", bis: "15:30", raum_id: "R1", behandler_id: null, art_id: "kontrolle", patient_id: b, titel: "Kontrolle", notiz: "", trotzdem: true });
      D.umstieg = { patient: 2, kartei: 4, termin: 1, zuletzt: jetzt() };
    }
    return { probe: f.get("probe") !== "false", dateien, felder: Object.fromEntries(Object.values(alle).map((y) => [y.art, Object.keys(y.zuordnung)]).concat([["leistung", ["code", "name", "preis", "abrechnung"]]])) };
  }],
  // Verwaltung
  ["GET", "/v1/benutzer", () => D.benutzer.map(({ pin, fehl, sperre, ...b }) => ({ ...b, gesperrt: sperre > Date.now() })).sort((a, b) => a.kuerzel.localeCompare(b.kuerzel))],
  ["POST", "/v1/benutzer", (_, w) => { if (!w.rollen.length) nein(422, "rolle_ungueltig", "Bitte mindestens eine Rolle wählen"); pinFormat(w.pin); if (D.benutzer.some((b) => b.kuerzel === w.kuerzel)) nein(409, "kuerzel_vergeben", "Dieses Kürzel gibt es schon"); const b = { id: id(), aktiv: true, fehl: 0, sperre: 0, ...w }; D.benutzer.push(b); personenliste(); return { id: b.id }; }],
  ["POST", "/v1/benutzer/:b/pin-zuruecksetzen", ([b], w) => { pinFormat(w.pin); Object.assign(benutzer(b), { pin: w.pin, fehl: 0, sperre: 0 }); return {}; }],
  ["POST", "/v1/benutzer/:b/entsperren", ([b]) => { Object.assign(benutzer(b), { fehl: 0, sperre: 0 }); return {}; }],
  ["POST", "/v1/benutzer/:b/deaktivieren", ([b]) => { if (b === D.sitzung.id) nein(409, "nicht_sich_selbst", "Man kann sich nicht selbst deaktivieren"); benutzer(b).aktiv = false; personenliste(); return {}; }],
  ["GET", "/v1/geraete", () => D.geraete],
  ["POST", "/v1/geraete/kopplungscode", (_, w) => { if (w.typ === "ipad" && !w.raum_id) nein(422, "raum_fehlt", "Ein iPad gehört immer zu einem Raum"); return { code: neuerCode(w.name, w.typ) }; }],
  ["POST", "/v1/geraete/:g/widerrufen", ([g]) => { D.geraete.find((x) => x.id === g).widerrufen = true; return {}; }],
  ["POST", "/v1/raeume", (_, w) => { D.start.raeume.push({ id: id(), name: w.name }); return {}; }],
  ["GET", "/v1/system/status", () => ({ platte_frei_prozent: 80, modelle: { llm: "Beispielantwort", asr: "Beispielgespräch" }, zertifikat_laeuft_ab: plusTage(D.heute, 312), tote_jobs: 0 })],
  // SMS-Erinnerung: nachgestellt, es geht nichts hinaus
  ["GET", "/ordi/sms", () => { const n = D.termine.map((t) => alsTermin(t).sms?.status); return { zugang: D.sms.zugang, simuliert: true, geplant: n.filter((x) => x === "geplant").length, gesendet: n.filter((x) => x === "gesendet").length, nicht_gesendet: 0, test: D.sms.test }; }],
  ["PUT", "/ordi/sms/zugang", () => { D.sms.zugang = true; return {}; }],
  ["POST", "/ordi/sms/test", (_, w) => { if (!/^(\+|0)[\d\s/().-]{8,}$/.test(w.nummer.trim())) nein(422, "sms_nummer_ungueltig", "Das ist keine gültige Mobilnummer"); D.sms.test = { id: id(), status: "gesendet", dienst_code: 2000, meldung: "" }; return { id: D.sms.test.id }; }],
  ["GET", "/ordi/fehlercodes", () => D.fehlercodes],
  ["GET", "/ordi/fehler", () => D.fehler.toSorted((a, b) => (a.status === "erledigt") - (b.status === "erledigt") || b.zuletzt.localeCompare(a.zuletzt))],
  ["POST", "/ordi/fehler", (_, w) => ({ vorfall: sammle(w.schluessel, "oberflaeche", { typ: w.typ, aufruf: w.bereich && `Bereich ${w.bereich}`, spur: w.spur.toReversed(), anzahl: w.anzahl, platz: D.geraete.find((g) => g.id === D.sitzung.geraet)?.name }) })],
  ["POST", "/ordi/fehler/:f/erledigt", ([f], w) => { Object.assign(D.fehler.find((x) => x.id === f) ?? nein(404, "nicht_gefunden", "Fehler nicht gefunden"), { status: w.erledigt ? "erledigt" : "offen", wieder: false }); notiere(w.erledigt ? "fehler_erledigt" : "fehler_wieder_offen"); return {}; }],
  ["POST", "/ordi/test/fehler", () => nein(500, "server_fehler", "Unerwarteter Fehler am Server", sammle("server_fehler", "server", { typ: "RuntimeError", aufruf: "POST /api/ordi/test/fehler", spur: ["ordi/app.py:560 testfehler"], platz: D.geraete.find((g) => g.id === D.sitzung.geraet)?.name }))],
  ["GET", "/v1/audit/pruefen", () => ({ ok: true })],
  ["GET", "/v1/audit", (_, __, q) => D.protokoll.toReversed().slice(0, Number(q.get("limit")))],
  ["GET", "/ordi/server", () => ({ rechner: "ORDI-SERVER", port: 8443, gestartet: vorMin(3 * 1440 + 95), datenbank_mb: 48.2, sicherung: { ziel: "C:\\OrdiSicherung", anzahl: 30, zuletzt: letzteSicherung().toISOString(), aktuell: true } })],
].map(([m, p, f]) => [m, new RegExp(`^${p.replace(/:\w+/g, "([^/]+)")}$`), f]);

const letzteSicherung = () => { const t = new Date(); t.setHours(20, 30, 0, 0); if (t > new Date()) t.setDate(t.getDate() - 1); return t; };
/** Behandler:in einer neuen Zeile: wer als Ärztin oder Arzt angemeldet ist. Beispieldaten entstehen ohne Anmeldung. */
const ichAlsArzt = () => (!wer() ? "U1" : hat("arzt") ? wer().id : null);
const sortiert = (p) => D.kartei.filter((k) => k.patient_id === p).sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id));
function aenderbar(k) { const z = D.kartei.find((x) => x.id === k); if (z.rechnung_id) nein(409, "verrechnet", "Die Leistung ist verrechnet. Zuerst die Honorarnote stornieren"); return z; }
function termin(w, tid) {
  if (w.bis <= w.von) nein(422, "zeit_ungueltig", "Das Ende muss nach dem Beginn liegen");
  if (!w.trotzdem) { const k = D.termine.find((t) => t.id !== tid && t.datum === w.datum && t.von < w.bis && t.bis > w.von && (t.raum_id === w.raum_id || (w.behandler_id && t.behandler_id === w.behandler_id) || (w.patient_id && t.patient_id === w.patient_id))); if (k) nein(409, "ueberschneidung", `${k.raum_id === w.raum_id ? "In diesem Raum" : k.behandler_id === w.behandler_id ? "Für diese:n Behandler:in" : "Für diese:n Patient:in"} gibt es zu dieser Zeit schon einen Termin`); }
  const { trotzdem, ...d } = w;
  if (tid) { const t = D.termine.find((x) => x.id === tid); if (["datum", "von", "patient_id"].some((f) => t[f] !== d[f])) t.seit = jetzt(); Object.assign(t, d); return { id: tid }; }
  const t = { id: id(), stand: "geplant", angekommen_am: null, seit: jetzt(), ...d };
  D.termine.push(t);
  return { id: t.id };
}

let bereit = null;
export async function demoApi(methode, pfad, daten) {
  await (bereit ??= starte());
  const [p, q] = pfad.split("?");
  const rollen = RECHTE.find(([r]) => r.test(`${methode} ${p}`))[1];
  if (rollen) {
    if (!wer()?.aktiv || Date.now() - D.sitzung.aktiv > SITZUNG_MIN * 60000 || D.geraete.find((g) => g.id === D.sitzung.geraet)?.widerrufen) { D.sitzung = null; nein(401, "nicht_angemeldet", "Bitte neu anmelden"); }
    D.sitzung.aktiv = Date.now();
    if (rollen.length && !hat(...rollen)) KEIN_RECHT();
  }
  for (const [m, muster, f] of R) {
    const t = m === methode && p.match(muster);
    if (t) { const e = f(t.slice(1).map(decodeURIComponent), daten, new URLSearchParams(q)); const a = PROTOKOLL.find(([x, r]) => x === methode && r.test(p)); if (a) notiere(a[2]); return e instanceof Blob ? e : klon(e); }
  }
  return NUR_SERVER();
}
