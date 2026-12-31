// Reiter Chairside: Einwilligung, Aufnahme, Rückfragen, Entwurf, Freigabe. Nach der Freigabe steht alles in der Kartei.
import { merke } from "./fehler.js";
import { ApiFehler, DEMO, Z, akteLaden, api, feld, fenster, frage, h, hat, melde, meldeFehler, name, schreibe, tag, tun, werte } from "./kern.js";
import { mikrofone, starte } from "./aufnahme.js";
import { oeffne } from "./kartei.js";
import { vorschlagKarte } from "./vorschlaege.js";

const STATUS = { angelegt: "vorbereitet", aufnahme: "Aufnahme läuft", nachlauf: "Sprache wird erkannt", extraktion: "Entwurf wird geschrieben", pruefung: "Entwurf wird geprüft", rueckfragen: "Rückfragen offen", bereit: "bereit zur Freigabe", freigegeben: "freigegeben", uebergabe: "wird übernommen", uebergabe_fehler: "Übernahme fehlgeschlagen", uebertragen: "in der Kartei", abgebrochen: "abgebrochen", abgeschlossen: "abgeschlossen" };
const ARBEITET = ["nachlauf", "extraktion", "pruefung", "freigegeben", "uebergabe"];
const C = { offen: null, daten: null, transkript: false, bearbeiten: false, laeuft: null, termin: null };
const MIKRO = "ordi-mikrofon"; // welches Mikrofon an diesem Platz zuletzt gewählt war
let uhr = null;

export const aufnahmeLaeuft = () => C.laeuft;

async function lade(bid) {
  C.offen = bid;
  const status = await tun(() => api("GET", `/v1/behandlungen/${bid}`));
  if (!status) { C.daten = null; return; }
  const d = { status };
  if (["rueckfragen", "bereit"].includes(status.status)) {
    [d.entwurf, d.fragen, d.transkript] = await Promise.all([api("GET", `/v1/behandlungen/${bid}/entwurf`), api("GET", `/v1/behandlungen/${bid}/rueckfragen`), api("GET", `/v1/behandlungen/${bid}/transkript`)]).catch((e) => { meldeFehler(e); return []; });
  }
  C.daten = d;
}

/** Solange der Server rechnet, alle zwei Sekunden nachsehen. */
function beobachte() {
  clearTimeout(uhr);
  const b = C.daten?.status;
  if (!b || !ARBEITET.includes(b.status)) return;
  uhr = setTimeout(async () => {
    if (Z.reiter !== "chairside" || !Z.token || Z.pid !== b.patient_id) return;
    const neu = await api("GET", `/v1/behandlungen/${b.id}`).catch(() => null);
    if (!neu) return beobachte();
    if (neu.status === b.status) { C.daten.status = neu; return beobachte(); }
    await lade(b.id);
    await tun(() => akteLaden());
    Z.neuZeichnen();
  }, DEMO ? 600 : 2000);
}

export async function pruefe(pid, bid) { C.bearbeiten = false; await lade(bid); await oeffne(pid, "chairside"); }

// ── Ansicht ──────────────────────────────────────────────────────────────
export function chairsideAnsicht() {
  const { einwilligung: ew, behandlungen, termine } = Z.akte;
  if (C.daten && C.daten.status.patient_id !== Z.pid) { C.daten = null; C.offen = null; }
  const heute = termine.filter((t) => t.datum === Z.start.heute && !["fertig", "nicht_erschienen"].includes(t.stand));
  beobachte();
  const laeuftHier = C.laeuft?.pid === Z.pid;
  return h("div", { class: "ansicht rollen" },
    h("div", { class: "kopfzeile" }, h("h1", {}, "Chairside"), h("span", {}, "Gespräch aufnehmen, Entwurf prüfen, freigeben.")),
    vorschlagKarte(),
    h("section", { class: "karte" }, h("h2", {}, "Einwilligung zur Aufnahme"),
      ew ? h("p", {}, "Liegt vor. ", h("button", { onclick: () => frage("Einwilligung widerrufen?", "Noch nicht freigegebene Aufnahmen und Entwürfe dieser Person werden sofort gelöscht.", "Widerrufen", async () => { C.daten = null; return !!(await schreibe("POST", `/v1/einwilligungen/${ew.id}/widerruf`, null, "Widerrufen")); }) }, "Widerruf erfassen"))
        : h("p", {}, "Fehlt noch. Ohne Einwilligung startet keine Aufnahme. ", h("button", { class: "haupt", onclick: () => schreibe("POST", `/v1/patienten/${Z.pid}/einwilligungen`, { umfang: { aufnahme: true }, form: "papier_scan" }, "Einwilligung erfasst") }, "Unterschrift auf Papier liegt vor"))),
    laeuftHier ? laufendeAufnahme() : ew && hat("arzt", "assistenz") && startKasten(heute),
    behandlungen.length > 0 && h("section", { class: "karte" }, h("h2", {}, "Einträge"), h("table", { class: "liste" }, h("tbody", {}, behandlungen.map((b) => h("tr", { class: b.id === C.offen ? "an" : "" }, h("td", {}, new Date(b.erstellt_am).toLocaleString("de-AT", { dateStyle: "short", timeStyle: "short" })), h("td", {}, h("span", { class: `status ${b.status}` }, STATUS[b.status] ?? b.status), b.offene_rueckfragen ? ` · ${b.offene_rueckfragen} offen` : ""),
      h("td", { class: "zahl" }, !["abgebrochen", "abgeschlossen", "uebertragen"].includes(b.status) && [h("button", { class: "haupt", onclick: async () => { C.bearbeiten = false; await lade(b.id); Z.neuZeichnen(); } }, "Öffnen"), ["angelegt", "aufnahme", "nachlauf", "extraktion", "pruefung", "rueckfragen", "bereit"].includes(b.status) && !laeuftHier && h("button", { onclick: () => verwerfen(b.id) }, "Verwerfen")])))))),
    C.daten && pruefkarte());
}

function verwerfen(bid) {
  frage("Eintrag verwerfen?", "Aufnahme und Entwurf werden gelöscht. Das lässt sich nicht rückgängig machen.", "Verwerfen", async () => {
    const ok = await schreibe("POST", `/v1/behandlungen/${bid}/abbrechen`, { grund: "manuell" }, "Verworfen");
    if (ok) { C.daten = null; C.offen = null; Z.neuZeichnen(); }
    return !!ok;
  });
}

// ── Aufnahme ─────────────────────────────────────────────────────────────
function startKasten(heute) {
  const t = heute.find((x) => x.id === C.termin) ?? heute[0];
  const mikro = h("select", { name: "mikro", "aria-label": "Mikrofon" }, h("option", { value: "" }, "Standard-Mikrofon"));
  mikrofone().then((l) => l.filter((m) => m.label).forEach((m) => mikro.append(h("option", { value: m.deviceId, selected: m.deviceId === localStorage.getItem(MIKRO) }, m.label)))).catch(() => {});
  const kasten = h("section", { class: "karte" }, h("h2", {}, "Neue Aufnahme"), h("div", { class: "felder" },
    feld("Termin", "termin", t?.id ?? "", "select", { auswahl: [...heute.map((t) => [t.id, `heute ${t.von} ${t.titel}`]), ["", "ohne Termin"]] }),
    feld("Raum", "raum", t?.raum_id ?? Z.ich.raum_id ?? "", "select", { auswahl: Z.start.raeume.map((r) => [r.id, r.name]) }),
    feld("Behandler:in", "behandler", t?.behandler_id ?? (hat("arzt") ? Z.ich.benutzer_id : ""), "select", { auswahl: Z.start.personen.filter((p) => p.arzt).map((p) => [p.id, p.name]) }),
    !DEMO && h("label", { class: "feld" }, h("span", {}, "Mikrofon"), mikro)),
  h("p", { class: "hinweis" }, "Zwei-Kanal-Funkmikrofon: links Behandler:in, rechts Patient:in. Alternativ nimmt das iPad im Raum auf, der Entwurf erscheint dann ebenfalls hier."),
  h("div", { class: "knoepfe" }, !DEMO && h("button", { class: "haupt aufnahme", onclick: () => { const w = werte(kasten); if (w.mikro) localStorage.setItem(MIKRO, w.mikro); else localStorage.removeItem(MIKRO); los(w); } }, "Aufnahme starten"),
    (Z.start.testmodus || DEMO) && h("button", { class: DEMO ? "haupt" : "", onclick: () => beispiel(werte(kasten).termin) }, "Beispielgespräch verwenden")));
  return kasten;
}

async function beispiel(termin_id) {
  if (!termin_id) return melde("Dafür bitte zuerst einen heutigen Termin anlegen und auswählen", "fehler");
  const b = await schreibe("POST", "/ordi/test/beispiel", { termin_id });
  if (b) { await lade(b.id); Z.neuZeichnen(); }
}

/** Aus dem Kalender: Akte öffnen und gleich aufnehmen. Fehlt die Einwilligung, bleibt der Termin vorgewählt. */
export async function aufnahmeAusTermin(t) {
  if (C.laeuft) return melde("An diesem Platz läuft schon eine Aufnahme", "fehler");
  C.termin = t.id;
  await oeffne(t.patient.id, "chairside");
  if (Z.pid !== t.patient.id) return;
  if (!Z.akte.einwilligung) return melde("Zuerst die Einwilligung zur Aufnahme erfassen", "fehler");
  if (DEMO) return beispiel(t.id);
  const mikros = await mikrofone().catch(() => []), gemerkt = localStorage.getItem(MIKRO);
  await los({ termin: t.id, raum: t.raum_id, behandler: t.behandler_id, mikro: mikros.some((m) => m.deviceId === gemerkt) ? gemerkt : "" });
}

async function los(w) {
  if (C.laeuft) return melde("An diesem Platz läuft schon eine Aufnahme", "fehler");
  const b = await tun(() => api("POST", "/v1/behandlungen", { termin_id: w.termin || null, patient_id: Z.pid, raum_id: w.raum, behandler_id: w.behandler || null }));
  if (!b) return;
  const l = (C.laeuft = { bid: b.id, pid: Z.pid, name: name(Z.akte.patient), sekunden: 0, pegel: null, stand: "verbindet", steuer: null });
  try {
    l.steuer = await starte(b.id, b.aufnahme_token, w.mikro, (n) => {
      Object.assign(l, n);
      if (n.fehler) {
        const weg = n.fehler === "mikrofon_weg";
        merke(weg ? "mikrofon_weg" : "tonblock_abgelehnt", { name: n.fehler });
        melde(weg ? "Das Mikrofon ist weg. Bitte prüfen und die Aufnahme beenden." : "Der Server hat einen Tonblock abgelehnt", "fehler", { nummer: weg ? "OH-8007" : "OH-8006" });
      }
      const el = document.getElementById("aufnahme-stand");
      if (el) el.replaceChildren(...aufnahmeStand(l));
      const m = document.getElementById("aufnahme-zeit");
      if (m) m.textContent = dauer(l.sekunden);
    });
  } catch (e) {
    C.laeuft = null;
    await tun(() => api("POST", `/v1/behandlungen/${b.id}/abbrechen`, { grund: "manuell" }));
    merke("mikrofon_fehler", e);
    melde(e.name === "NotAllowedError" ? "Der Zugriff auf das Mikrofon wurde nicht erlaubt" : "Das Mikrofon lässt sich nicht öffnen", "fehler", { nummer: "OH-8005" });
  }
  await tun(() => akteLaden());
  Z.neuZeichnen();
}

const dauer = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const balken = (text, db) => h("div", { class: "pegel" }, h("span", {}, text), h("i", {}, h("b", { style: { width: `${Math.max(0, Math.min(100, (db + 60) * 1.8))}%` } })), db < -55 && h("em", {}, "stumm?"));
const aufnahmeStand = (l) => [h("b", { class: "zeit" }, dauer(l.sekunden)), l.stand === "getrennt" ? h("span", { class: "hinweis" }, "Verbindung unterbrochen, der Ton wird nachgesendet.") : null, l.pegel && balken("Behandler:in", l.pegel.L), l.pegel && balken("Patient:in", l.pegel.R), l.pegel?.mono && h("p", { class: "hinweis" }, "Beide Kanäle sind gleich. Ist wirklich das Zwei-Kanal-Mikrofon ausgewählt?")].filter(Boolean);

function laufendeAufnahme() {
  return h("section", { class: "karte aufnahme-laeuft" }, h("h2", {}, h("i", { class: "punkt" }), "Aufnahme läuft"), h("div", { id: "aufnahme-stand" }, aufnahmeStand(C.laeuft)), h("div", { class: "knoepfe" }, h("button", { class: "haupt", onclick: stoppe }, "Aufnahme beenden")));
}

export async function stoppe() {
  const l = C.laeuft;
  if (!l?.steuer) return;
  melde("Aufnahme wird abgeschlossen");
  const erg = await l.steuer.stopp();
  if (erg !== "ok") await tun(() => api("POST", `/v1/behandlungen/${l.bid}/stopp`));
  C.laeuft = null;
  if (!Z.token) return;
  await lade(l.bid);
  if (Z.pid === l.pid) await tun(() => akteLaden());
  Z.neuZeichnen();
}

export function aufnahmeLeiste() {
  const l = C.laeuft;
  return l && h("button", { class: "aufnahme-leiste", onclick: () => oeffne(l.pid, "chairside") }, h("i", { class: "punkt" }), `Aufnahme ${l.name} `, h("span", { id: "aufnahme-zeit" }, dauer(l.sekunden)));
}

// ── Prüfen und freigeben ─────────────────────────────────────────────────
function pruefkarte() {
  const { status: b, entwurf: e, fragen = [], transkript } = C.daten;
  if (!e) return h("section", { class: "karte" }, h("h2", {}, STATUS[b.status]), ARBEITET.includes(b.status) ? h("p", {}, h("i", { class: "dreh" }), "Der Server arbeitet. Diese Seite aktualisiert sich von selbst.") : null, b.hinweis && h("p", { class: "hinweis" }, b.hinweis));
  const arzt = hat("arzt");
  const offen = fragen.filter((f) => !f.beantwortet);
  const antworte = async (f, art, wert = null) => {
    const r = await tun(() => api("POST", `/v1/behandlungen/${b.id}/rueckfragen/${f.id}/antwort`, { art, wert }, { einmal: true }));
    if (r) { await lade(b.id); await tun(() => akteLaden()); Z.neuZeichnen(); }
  };
  const FREI = { zahn_unklar: "Anderer Zahn", flaeche_unklar: "Flächen, z. B. MO" };
  const zeigen = (id) => { C.transkript = true; Z.neuZeichnen(); setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "center" }), 0); };
  return h("section", { class: "karte pruefen" }, h("div", { class: "kopfzeile" }, h("h2", {}, offen.length ? `${offen.length} Rückfrage${offen.length > 1 ? "n" : ""} vor der Freigabe` : "Eintrag prüfen und freigeben")),
    fragen.map((f) => h("div", { class: "rueckfrage" + (f.beantwortet ? " fertig" : "") }, h("p", {}, f.beantwortet && "✓ ", f.frage), f.beantwortet ? null : [f.zitate.map((z) => h("button", { class: "zitat", title: "Im Gespräch zeigen", onclick: () => zeigen(z.abschnitt) }, `„${z.zitat}“ (${z.zeit})`)),
      arzt ? h("div", { class: "knoepfe" }, f.knoepfe.map((x) => h("button", { class: "haupt", onclick: () => antworte(f, "vorschlag", x) }, x)),
        FREI[f.typ] && h("form", { class: "zeile", onsubmit: (ev) => { ev.preventDefault(); antworte(f, "freitext", ev.target.elements[0].value); } }, h("input", { class: "klein", placeholder: FREI[f.typ], "aria-label": FREI[f.typ], required: true }), h("button", {}, "Übernehmen")),
        h("button", { onclick: () => antworte(f, "bestaetigt") }, "Passt so"), !f.feld.startsWith("entfernt:") && h("button", { onclick: () => antworte(f, "nicht_dokumentieren") }, "Nicht dokumentieren")) : h("p", { class: "hinweis" }, "Rückfragen beantwortet die Ärztin oder der Arzt.")])),
    h("div", { class: "pruef-spalten" },
      h("div", {}, h("div", { class: "kopfzeile" }, h("h3", {}, "So kommt es in die Kartei"), arzt && h("button", { onclick: () => { C.bearbeiten = !C.bearbeiten; Z.neuZeichnen(); } }, C.bearbeiten ? "Bearbeiten beenden" : "Text ändern")),
        C.bearbeiten ? entwurfFormular(b, e) : h("pre", { class: "entwurf" }, e.kartei_text.replace(/^\[ENTWURF.*\]\n/, ""))),
      h("div", {}, h("h3", {}, "Leistungen"), h("table", { class: "liste" }, h("tbody", {}, e.leistungen.map((l) => {
        const k = Z.start.katalog.find((x) => x.chairside === l.position);
        const weg = l.status === "gestrichen";
        return h("tr", { class: weg ? "alt" : "" }, h("td", {}, h("input", { type: "checkbox", checked: !weg, disabled: !arzt, "aria-label": `${k?.name ?? l.position} übernehmen`, onchange: async () => { const r = await tun(() => api("PATCH", `/v1/behandlungen/${b.id}/leistungen/${l.id}`, { status: weg ? "bestaetigt" : "gestrichen" })); if (r) C.daten.entwurf = r; Z.neuZeichnen(); } })), h("td", { class: "kuerzel" }, k?.code ?? "?"), h("td", {}, k ? k.name : `${l.position}: keinem Kürzel zugeordnet, bitte im Leistungskatalog ergänzen`), h("td", {}, l.zahn_fdi ?? ""));
      }), !e.leistungen.length && h("tr", {}, h("td", { class: "leer" }, "Keine Leistung erkannt."))))),
    ),
    h("details", { open: C.transkript, ontoggle: (ev) => { C.transkript = ev.target.open; } }, h("summary", {}, "Gespräch nachlesen"), h("ol", { class: "transkript" }, transkript.abschnitte.filter((a) => !a.verworfen_grund).map((a) => h("li", { id: a.id, class: a.sprecher }, h("b", {}, { arzt: "Behandler:in", patient: "Patient:in", assistenz: "Assistenz" }[a.sprecher] ?? "Unklar"), h("span", {}, a.text))))),
    arzt ? h("form", { class: "freigabe", onsubmit: (ev) => { ev.preventDefault(); freigeben(b, ev.target); } }, h("label", {}, h("span", {}, "Mit PIN freigeben"), h("input", { type: "password", name: "pin", inputmode: "numeric", autocomplete: "off", required: true, disabled: offen.length > 0 || C.bearbeiten })), h("button", { class: "haupt", disabled: offen.length > 0 || C.bearbeiten }, "Freigeben und in die Kartei"), h("small", {}, offen.length ? "Zuerst die Rückfragen beantworten." : C.bearbeiten ? "Zuerst das Bearbeiten beenden." : "Danach wird die Aufnahme gelöscht.")) : h("p", { class: "hinweis" }, "Freigeben kann nur eine Ärztin oder ein Arzt."));
}

async function freigeben(b, f) {
  const knopf = f.querySelector("button");
  knopf.disabled = true;
  const pin = f.elements.pin.value;
  const r = await tun(async () => {
    const c = await api("POST", `/v1/behandlungen/${b.id}/freigabe/challenge`);
    if (c.entwurf_version !== C.daten.entwurf.version) { await lade(b.id); Z.neuZeichnen(); throw new ApiFehler(409, { title: "Der Eintrag wurde inzwischen geändert. Bitte noch einmal prüfen.", code: "version_veraltet", nummer: "OH-2002" }); }
    return api("POST", `/v1/behandlungen/${b.id}/freigabe`, { entwurf_version: c.entwurf_version, challenge: c.challenge, methode: "pin", pin }, { einmal: true });
  });
  knopf.disabled = false;
  if (!r) { f.elements.pin.value = ""; return; }
  C.daten = null; C.offen = null;
  await tun(() => akteLaden());
  const n = Z.akte.vorschlaege.length;
  if (!n) { Z.reiter = "zahnschema"; Z.modus = "kartei"; }
  Z.neuZeichnen();
  document.querySelector(".vorschlaege")?.scrollIntoView();
  melde(n ? `Freigegeben und in die Kartei übernommen. ${n === 1 ? "Ein Vorschlag wartet" : `${n} Vorschläge warten`} auf Sie.` : "Freigegeben und in die Kartei übernommen");
}

/** Felder des Entwurfs mit ihrem JSON-Pointer; gespeichert wird beim Verlassen des Feldes. */
function entwurfFormular(b, e) {
  const i = e.inhalt, felder = [];
  const dazu = (text, pfad, wert) => felder.push([text, pfad, wert]);
  if (i.kurzfassung) dazu("Kurzfassung", "/kurzfassung/text", i.kurzfassung.text);
  if (i.anlass) dazu("Anlass", "/anlass/text", i.anlass.text);
  i.anamnese_aenderungen.forEach((x, n) => dazu("Anamnese", `/anamnese_aenderungen/${n}/text`, x.text));
  i.befunde.forEach((x, n) => { dazu("Befund: Zahn", `/befunde/${n}/zahn_fdi`, x.zahn_fdi); dazu("Befund", `/befunde/${n}/beschreibung`, x.beschreibung); });
  i.therapie.forEach((x, n) => { dazu("Therapie: Zahn", `/therapie/${n}/zahn_fdi`, x.zahn_fdi); dazu("Therapie", `/therapie/${n}/beschreibung`, x.beschreibung); dazu("Material", `/therapie/${n}/material`, x.material); });
  i.aufklaerung.forEach((x, n) => { dazu("Aufklärung", `/aufklaerung/${n}/inhalt`, x.inhalt); });
  if (i.folgetermin) { dazu("Folgetermin wann", "/folgetermin/wann", i.folgetermin.wann); dazu("Folgetermin Zweck", "/folgetermin/zweck", i.folgetermin.zweck); }
  return h("div", { class: "entwurf-felder" }, felder.map(([text, pfad, wert]) => feld(text, pfad, wert ?? "", /zahn_fdi|material|wann|zweck/.test(pfad) ? "text" : "textarea", { rows: 2, onchange: async (ev) => {
    const r = await tun(() => api("PATCH", `/v1/behandlungen/${b.id}/entwurf`, [{ op: "replace", path: pfad, value: ev.target.value.trim() || null }], { kopf: { "If-Match": String(C.daten.entwurf.version) } }), "Gespeichert");
    if (r) C.daten.entwurf = r; else { await lade(b.id); Z.neuZeichnen(); }
  } })));
}

// ── Listen über alle Personen ────────────────────────────────────────────
export async function freigabenFenster() {
  const l = await tun(() => api("GET", "/ordi/chairside"));
  if (!l) return;
  const d = fenster("Freigaben", [l.uebernahme_fehler.length > 0 && h("p", { class: "hinweis" }, `${l.uebernahme_fehler.length} Eintrag konnte nicht in die Kartei übernommen werden. `, h("button", { type: "button", onclick: async () => { const r = await tun(() => api("POST", "/ordi/chairside/uebernehmen")); if (r) { melde(`${r.anzahl} übernommen`); d.close(); } } }, "Erneut versuchen")),
    h("table", { class: "liste" }, h("tbody", {}, l.offen.map((b) => h("tr", {}, h("td", {}, h("b", {}, name(b.patient))), h("td", {}, tag(b.erstellt_am)), h("td", {}, b.behandler), h("td", {}, h("span", { class: `status ${b.status}` }, STATUS[b.status]), b.offene_rueckfragen ? ` · ${b.offene_rueckfragen} offen` : ""), h("td", { class: "zahl" }, h("button", { type: "button", class: "haupt", onclick: () => { d.close(); pruefe(b.patient_id, b.id); } }, "Prüfen")))), !l.offen.length && h("tr", {}, h("td", { class: "leer" }, "Alles freigegeben.")))),
    l.vorschlaege.length > 0 && [h("h3", {}, "Offene Vorschläge aus Gesprächen"), h("table", { class: "liste" }, h("tbody", {}, l.vorschlaege.map((v) => h("tr", {}, h("td", {}, h("b", {}, name(v.patient))), h("td", {}, v.anzahl === 1 ? "1 Vorschlag" : `${v.anzahl} Vorschläge`), h("td", { class: "zahl" }, h("button", { type: "button", onclick: () => { d.close(); oeffne(v.patient.id, "chairside"); } }, "Ansehen"))))))]], [["Schließen"]], { klasse: "mittel" });
}

export async function aufgabenFenster() {
  const l = await tun(() => api("GET", "/v1/aufgaben"));
  if (!l) return;
  const d = fenster("Aufgaben aus Gesprächen", h("table", { class: "liste" }, h("tbody", {}, l.filter((a) => a.status === "offen").map((a) => h("tr", {}, h("td", {}, h("input", { type: "checkbox", "aria-label": `${a.text} erledigt`, onchange: async (e) => { const r = await tun(() => api("POST", `/v1/aufgaben/${a.id}/erledigt`, { erledigt: e.target.checked })); if (r) e.target.closest("tr").classList.toggle("alt", e.target.checked); } })), h("td", {}, h("button", { type: "button", class: "verweis", onclick: () => { d.close(); oeffne(a.patient.id, a.art === "termin" ? "pattermine" : "zahnschema"); } }, a.patient.anzeigename)), h("td", {}, a.text), h("td", {}, a.frist ?? ""))), !l.some((a) => a.status === "offen") && h("tr", {}, h("td", { class: "leer" }, "Keine offenen Aufgaben.")))), [["Schließen"]], { klasse: "mittel" });
}
