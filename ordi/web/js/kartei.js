// Linke Spalte und Hauptansicht: Zahnschema, Kürzelleisten, Karteitabelle, Eingabezeile.
import { Z, alter, api, akteLaden, cent, euro, feld, fenster, frage, h, hat, melde, name, schreibe, tag, tun, vorschau, werte } from "./kern.js";
import { lies, zeilen } from "./eingabe.js";
import { befund, schema } from "./schema.js";

export const MODI = [["kartei", "Kartei"], ["plan", "HK Plan"], ["planrot", "Pl. rot"], ["plangelb", "Pl. gelb"], ["status", "Altbefund"]];
export const STATUS = [["karies", "Karies"], ["fuellung", "Füllung"], ["komposit", "Komposit"], ["inlay", "Inlay"], ["krone", "Krone"], ["brueckenglied", "Brückenglied"], ["veneer", "Veneer"], ["implantat", "Implantat"], ["wurzel", "Wurzelfüllung"], ["stift", "Stift"], ["retiniert", "retiniert"], ["gelockert", "gelockert"], ["ersetzt", "ersetzt"], ["fehlt", "fehlt"], ["gesund", "gesund / zurücksetzen"]];
const STATUSNAME = Object.fromEntries(STATUS);
export const MIT_FLAECHE = ["karies", "fuellung", "komposit", "inlay"];

const katalog = () => Z.start.katalog.filter((l) => l.aktiv);
const plan = () => Z.akte.plaene.find((p) => p.id === Z.planId);
const wahlText = () => [...Z.wahl].map(([z, f]) => (f ? `${z} ${f}` : z)).join(" ");

// ── Linke Spalte ─────────────────────────────────────────────────────────
export function patientenkasten() {
  const { patient: p, konto, kartei } = Z.akte;
  const letzte = kartei.filter((k) => k.art === "leistung" || k.art === "text").at(-1);
  const medizin = [["Warnhinweis", p.warnhinweis, "dringend"], ["Allergien", p.allergien, "dringend"], ["Erkrankungen", p.erkrankungen, ""], ["Medikamente", p.medikamente, ""]].filter(([, text]) => text);
  return h("section", { class: "pat-kasten", "aria-label": "Patient" },
    h("div", { class: "pat-name" }, h("b", {}, p.nachname.toUpperCase()), h("span", {}, `${p.titel} ${p.vorname}`.trim())),
    h("dl", {},
      h("dt", {}, "G:"), h("dd", {}, p.geburtsdatum ? `${tag(p.geburtsdatum)} (${alter(p.geburtsdatum)})` : "fehlt"),
      h("dt", {}, "L:"), h("dd", {}, letzte ? tag(letzte.datum) : "noch nie"),
      h("dt", {}, "P:"), h("dd", {}, String(p.nr)),
      h("dt", {}, "V:"), h("dd", {}, p.versicherung || "keine Angabe")),
    medizin.length > 0 && h("button", { class: "warnung", title: "Stammdaten öffnen", onclick: () => { Z.reiter = "stammdaten"; Z.neuZeichnen(); } }, medizin.map(([titel, text, klasse]) => h("span", { class: klasse }, h("small", {}, titel), text))),
    h("button", { class: "saldo" + (konto.saldo_cent < 0 ? " offen" : ""), title: "Finanz (F8)", onclick: () => { Z.reiter = "finanz"; Z.neuZeichnen(); } }, "N: ", h("b", {}, euro(konto.saldo_cent)), " €"));
}

export function linkeSpalte() {
  const gruppen = [...new Set(katalog().filter((l) => l.leiste === "raster" && l.gruppe).map((l) => l.gruppe))];
  if (!gruppen.includes(Z.raster)) Z.raster = gruppen[0];
  return [
    patientenkasten(),
    h("div", { class: "knopfpaar" },
      h("button", { class: Z.milch ? "an" : "", "aria-pressed": String(Z.milch), onclick: () => { Z.milch = !Z.milch; Z.wahl.clear(); Z.neuZeichnen(); } }, "Milchzahn"),
      h("button", { onclick: () => { Z.reiter = "zahnschema"; Z.modus = "kartei"; Z.neuZeichnen(); } }, "Kartei")),
    h("button", { class: "breit", onclick: honorarnote }, "Honorarnote erstellen"),
    h("div", { class: "raster" },
      h("div", { class: "raster-reiter", role: "tablist" }, gruppen.map((g) => h("button", { role: "tab", "aria-selected": String(g === Z.raster), onclick: () => { Z.raster = g; Z.neuZeichnen(); } }, g))),
      h("div", { class: "raster-codes" }, katalog().filter((l) => l.leiste === "raster" && l.gruppe === Z.raster).map(codeKnopf))),
    h("button", { class: "breit dunkel", onclick: () => (plan() ? vorschau(`Heilkostenplan ${plan().nr}`, `/ordi/patienten/${Z.pid}/plaene/${plan().id}/druck`) : melde("Es gibt noch keinen Heilkostenplan", "fehler")) }, "HK-Plan Druck"),
    h("button", { class: "breit dunkel", onclick: () => neuerPlan() }, "Neuer HK Plan"),
    h("fieldset", { class: "modus" }, h("legend", {}, "Eintragen in"), MODI.map(([w, t]) => h("label", { class: w }, h("input", { type: "radio", name: "modus", value: w, checked: Z.modus === w, onchange: () => { Z.modus = w; Z.neuZeichnen(); } }), t))),
  ];
}

export async function neuerPlan(kopie_von = null) {
  const r = await schreibe("POST", `/ordi/patienten/${Z.pid}/plaene`, { name: "", kopie_von }, "Heilkostenplan angelegt");
  if (r?.id) { Z.planId = r.id; Z.modus = "plan"; Z.neuZeichnen(); }
}

// ── Eintragen ────────────────────────────────────────────────────────────
function codeKnopf(l) {
  return h("button", { class: `code ${l.farbe}`, title: `${l.name}${l.preis_cent ? `, ${euro(l.preis_cent)} €` : ""}`, "data-code": l.code, onclick: () => codeKlick(l) }, l.code);
}

function codeKlick(l) {
  const art = Z.modus === "status" ? "kartei" : Z.modus;
  const z = zeilen(l, [...Z.wahl], { nurPlan: art !== "kartei" });
  if (z.fehlt) {
    const feldK = document.querySelector("#eingabe [name=code]");
    if (feldK) { feldK.value = l.code; document.querySelector("#eingabe [name=zaehne]").focus(); }
    return melde(z.fehlt, "fehler");
  }
  return trageEin(z.zeilen, l);
}

async function trageEin(zeilenListe, l) {
  const datum = document.querySelector("#eingabe [name=datum]")?.value || Z.start.heute;
  let ok;
  if (Z.modus === "plan") {
    if (!plan()) {
      const r = await tun(() => api("POST", `/ordi/patienten/${Z.pid}/plaene`, { name: "" }));
      if (!r) return;
      Z.planId = r.id;
    }
    ok = await schreibe("POST", `/ordi/plaene/${Z.planId}/positionen`, { zeilen: zeilenListe }, `${l.code} im Heilkostenplan`);
  } else {
    const art = Z.modus === "planrot" || Z.modus === "plangelb" ? Z.modus : "leistung";
    ok = await schreibe("POST", `/ordi/patienten/${Z.pid}/kartei`, { zeilen: zeilenListe.map((z) => ({ art, datum, ...z })) }, `${l.code} eingetragen`);
  }
  if (ok) { Z.wahl.clear(); Z.neuZeichnen(); }
}

async function statusSetzen(code) {
  if (!Z.wahl.size) return melde("Bitte zuerst einen Zahn wählen", "fehler");
  if (MIT_FLAECHE.includes(code) && [...Z.wahl.values()].some((f) => !f)) return melde("Bitte die Flächen am Zahn anklicken", "fehler");
  const ok = await schreibe("POST", `/ordi/patienten/${Z.pid}/kartei`, { zeilen: [...Z.wahl].map(([zahn, f]) => ({ art: "status", code, zahn, flaechen: MIT_FLAECHE.includes(code) ? f : "" })) }, `${STATUSNAME[code]} gespeichert`);
  if (ok) { Z.wahl.clear(); Z.neuZeichnen(); }
}

export function zahnKlick(zahn, flaeche) {
  if (flaeche) {
    const alt = Z.wahl.get(zahn) ?? "";
    Z.wahl.set(zahn, alt.includes(flaeche) ? alt.replace(flaeche, "") : alt + flaeche);
  } else if (Z.wahl.has(zahn)) Z.wahl.delete(zahn);
  else Z.wahl.set(zahn, "");
  const kasten = document.getElementById("schema-kasten");
  kasten?.replaceChildren(zeichneSchema());
  kasten?.querySelector(`[data-zahn="${zahn}"]`)?.focus({ preventScroll: true });
  const e = document.querySelector("#eingabe [name=zaehne]");
  if (e) e.value = wahlText();
}

function zeichneSchema() {
  return schema(befund(Z.akte.kartei, Z.start.katalog, plan()?.positionen), Z.wahl, Z.milch, zahnKlick);
}

function eingabezeile() {
  const f = h("form", { id: "eingabe", autocomplete: "off", onsubmit: async (e) => {
    e.preventDefault();
    const w = werte(f);
    const gelesen = lies(`${w.zaehne} ${w.code}`.trim(), Z.start.katalog);
    if (gelesen.fehler) return melde(gelesen.fehler, "fehler");
    const preis = cent(w.preis);
    if (Number.isNaN(preis)) return melde("Der Preis ist keine Zahl, z. B. 120,50", "fehler");
    const begruendung = [gelesen.rest, w.begruendung].filter(Boolean).join(" ");
    if (gelesen.leistung) {
      const nurPlan = Z.modus !== "kartei" && Z.modus !== "status";
      const z = zeilen(gelesen.leistung, gelesen.zaehne, { nurPlan });
      if (z.fehlt) return melde(z.fehlt, "fehler");
      return trageEin(z.zeilen.map((x) => ({ ...x, begruendung, ...(preis !== null && { betrag_cent: preis }) })), gelesen.leistung);
    }
    if (!begruendung) return melde(gelesen.zaehne.length ? "Bitte ein Kürzel angeben, z. B. K2" : "Die Eingabe ist leer", "fehler");
    // Kein Kürzel: freier Karteitext, auf Wunsch zu einem Zahn
    const ziele = gelesen.zaehne.length ? gelesen.zaehne : [["", ""]];
    const ok = await schreibe("POST", `/ordi/patienten/${Z.pid}/kartei`, { zeilen: ziele.map(([zahn, flaechen]) => ({ art: "text", text: begruendung, zahn, flaechen, datum: w.datum })) }, "Text eingetragen");
    if (ok) { Z.wahl.clear(); Z.neuZeichnen(); }
  } },
  h("input", { name: "zaehne", placeholder: "Zähne, Flächen, Kürzel … z. B. 36 mo K2", "aria-label": "Zähne, Flächen und Kürzel", value: wahlText(), class: "gross" }),
  h("input", { name: "datum", type: "date", value: Z.start.heute, max: Z.start.heute, "aria-label": "Datum" }),
  h("button", { type: "button", title: "Heute", onclick: () => { f.elements.datum.value = Z.start.heute; } }, "H"),
  h("input", { name: "code", placeholder: "Kürzel", "aria-label": "Kürzel", list: "kuerzel", class: "klein" }),
  h("input", { name: "begruendung", placeholder: "Begründung oder freier Text", "aria-label": "Begründung oder freier Text", class: "gross" }),
  h("input", { name: "preis", placeholder: "Preis", "aria-label": "Preis in Euro", inputmode: "decimal", class: "klein" }),
  h("button", { class: "ok" }, "OK"),
  h("button", { type: "button", class: "xx", title: "Eingabe leeren", onclick: () => { Z.wahl.clear(); Z.neuZeichnen(); } }, "XX"),
  h("datalist", { id: "kuerzel" }, katalog().map((l) => h("option", { value: l.code }, l.name))));
  return f;
}

// ── Tabelle ──────────────────────────────────────────────────────────────
function karteiZeile(k) {
  const an = (x) => (x ? "×" : "");
  const alt = k.storniert || k.ersetzt;
  return h("tr", { class: [k.art, k.datum === Z.start.heute && "heute", alt && "alt", k.quelle === "chairside" && "ausgespraech"].filter(Boolean).join(" "), tabindex: 0, ondblclick: () => bearbeiten(k), onkeydown: (e) => { if (e.key === "Enter") bearbeiten(k); } },
    h("td", { class: "mitte" }, an(k.abrechnung === "K")), h("td", { class: "mitte" }, an(k.abrechnung === "P")),
    h("td", { class: "mitte", title: k.rechnung_id ? "verrechnet" : null }, k.rechnung_id ? "€" : ""),
    h("td", { class: "datum" }, tag(k.datum)), h("td", {}, k.zahn), h("td", { class: "kuerzel" }, k.art === "status" ? "Stat" : k.code), h("td", {}, k.flaechen),
    h("td", { class: "text" }, k.art === "status" ? `Altbefund: ${STATUSNAME[k.code]}` : k.text, k.quelle === "chairside" && h("span", { class: "marke", title: "Aus dem freigegebenen Chairside-Eintrag" }, "Chairside"), k.quelle === "import" && h("span", { class: "marke", title: "Aus Softdent übernommen" }, "Softdent"), alt && h("span", { class: "marke" }, k.ersetzt ? "geändert" : "gelöscht")),
    h("td", { class: "text" }, k.begruendung), h("td", { class: "zahl" }, k.art === "leistung" ? euro(k.betrag_cent) : ""), h("td", {}, k.behandler || k.erstellt_von));
}

function bearbeiten(k) {
  if (k.storniert || k.ersetzt || !hat("arzt", "assistenz")) return;
  const felder = [
    feld("Datum", "datum", k.datum, "date", { max: Z.start.heute }), feld("Zahn", "zahn", k.zahn), feld("Flächen", "flaechen", k.flaechen),
    k.art === "text" || k.art === "status" ? null : feld("Kürzel", "code", k.code),
    k.art === "leistung" && feld("Abrechnung", "abrechnung", k.abrechnung, "select", { auswahl: [["K", "Kasse"], ["P", "Privat"]] }),
    k.art === "leistung" && feld("Honorar in €", "preis", euro(k.betrag_cent)),
    k.art !== "status" && feld("Text", "text", k.text, "textarea", { breit: true, rows: k.art === "text" ? 8 : 2 }),
    k.art !== "text" && feld("Begründung", "begruendung", k.begruendung, "text", { breit: true }),
  ];
  fenster("Karteizeile", h("div", { class: "felder" }, felder), [
    ["Speichern", async (d) => {
      const { preis, ...w } = werte(d);
      if (preis !== undefined) { w.betrag_cent = cent(preis); if (Number.isNaN(w.betrag_cent)) { melde("Der Preis ist keine Zahl", "fehler"); return false; } }
      return !!(await schreibe("PUT", `/ordi/kartei/${k.id}`, w, "Geändert. Der alte Stand bleibt in der Historie."));
    }],
    ["Löschen", async () => !!(await schreibe("DELETE", `/ordi/kartei/${k.id}`, null, "Gelöscht. In der Historie bleibt die Zeile sichtbar.")), "gefahr"],
    ["Abbrechen"]]);
}

function tabelle() {
  const liste = Z.historie ?? Z.akte.kartei;
  const sichtbar = liste.filter((k) => Z.modus === "status" || k.art !== "status");
  return h("div", { class: "tabelle", id: "kartei-tabelle" }, h("table", {},
    h("thead", {}, h("tr", {}, ["K", "P", "PR", "Datum", "Zahn", "Code", "Fläche", "Behandlung", "Begründung", "Honorar", "Ma"].map((x) => h("th", { title: { K: "Kasse", P: "Privat", PR: "Verrechnet", Ma: "Mitarbeiter:in" }[x] }, x)))),
    h("tbody", {}, sichtbar.length ? sichtbar.map(karteiZeile) : h("tr", {}, h("td", { colspan: 11, class: "leer" }, "Noch keine Einträge. Zahn anklicken und ein Kürzel wählen, oder unten eintippen.")))));
}

export function zahnschemaAnsicht() {
  const status = Z.modus === "status";
  const p = plan();
  const leiste = (wo) => h("div", { class: "codeleiste", role: "toolbar", "aria-label": `Kürzel ${wo}` }, katalog().filter((l) => l.leiste === wo).map(codeKnopf));
  const seite = h("div", { class: "hkp-liste" }, Z.akte.plaene.map((x) => h("button", { class: x.status + (x.id === Z.planId ? " an" : ""), title: x.status, onclick: () => { Z.planId = x.id; Z.neuZeichnen(); } }, `${x.nr} · ${tag(x.datum).slice(0, 6)}`)),
    !Z.akte.plaene.length && h("small", {}, "Kein HK-Plan"));
  const info = h("aside", { class: "schema-info" },
    h("b", {}, "Heilkostenplan"), p ? h("div", {}, p.name, h("br"), `${euro(p.summe_cent)} €`) : h("div", {}, "keiner"),
    h("b", {}, "Recall"), h("div", {}, tag(Z.akte.patient.recall_am) || "nicht gesetzt"),
    h("b", {}, "Zuweiser"), h("div", {}, Z.akte.patient.zuweiser || "keiner"));
  const el = h("div", { class: `ansicht kartei-ansicht modus-${Z.modus}` },
    status ? h("div", { class: "codeleiste status", role: "toolbar", "aria-label": "Altbefund" }, STATUS.map(([w, t]) => h("button", { class: "code", onclick: () => statusSetzen(w) }, t))) : leiste("oben"),
    h("div", { class: "schema-reihe" }, seite, h("div", { id: "schema-kasten" }, zeichneSchema()), info),
    !status && leiste("unten"),
    tabelle(),
    h("div", { class: "eingabe-reihe" }, hat("arzt", "assistenz") ? eingabezeile() : h("p", {}, "Eintragen dürfen Ärzt:innen und Assistenz."),
      h("button", { class: Z.historie ? "an" : "", "aria-pressed": String(!!Z.historie), title: "Auch geänderte und gelöschte Zeilen zeigen", onclick: async () => {
        Z.historie = Z.historie ? null : (await tun(() => api("GET", `/ordi/patienten/${Z.pid}/kartei?historie=true`))) ?? null;
        Z.neuZeichnen();
      } }, "Historie")));
  queueMicrotask(() => {
    const t = document.getElementById("kartei-tabelle");
    if (t) t.scrollTop = t.scrollHeight;
    if (!document.querySelector("dialog[open]")) document.querySelector("#eingabe [name=zaehne]")?.focus({ preventScroll: true });
  });
  return el;
}

// ── Planung ──────────────────────────────────────────────────────────────
export function planungAnsicht() {
  const PLANSTATUS = [["offen", "offen"], ["angenommen", "angenommen"], ["abgelehnt", "abgelehnt"], ["erledigt", "erledigt"]];
  const karte = (p) => h("section", { class: "hkp " + (p.id === Z.planId ? "an" : "") },
    h("header", {},
      h("input", { value: p.name, "aria-label": "Name der Variante", onchange: (e) => schreibe("PATCH", `/ordi/plaene/${p.id}`, { name: e.target.value }, "Gespeichert") }),
      h("select", { "aria-label": "Status", onchange: (e) => schreibe("PATCH", `/ordi/plaene/${p.id}`, { status: e.target.value }, "Gespeichert") }, PLANSTATUS.map(([w, t]) => h("option", { value: w, selected: w === p.status }, t)))),
    h("table", {}, h("thead", {}, h("tr", {}, ["Zahn", "Code", "Leistung", "Honorar", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, p.positionen.map((x) => h("tr", { class: x.erledigt ? "erledigt" : "" }, h("td", {}, `${x.zahn} ${x.flaechen}`), h("td", { class: "kuerzel" }, x.code), h("td", {}, x.text), h("td", { class: "zahl" }, euro(x.betrag_cent)),
        h("td", { class: "zahl" }, x.erledigt ? "in Kartei" : [h("button", { title: "Als erledigt in die Kartei übernehmen", onclick: () => schreibe("POST", `/ordi/planpositionen/${x.id}/kartei`, null, "In die Kartei übernommen") }, "→ Kartei"), h("button", { "aria-label": `${x.code} entfernen`, onclick: () => schreibe("DELETE", `/ordi/planpositionen/${x.id}`, null, "Entfernt") }, "✕")]))),
      !p.positionen.length && h("tr", {}, h("td", { colspan: 5, class: "leer" }, "Noch leer. „Bearbeiten“ wählen, dann Zahn und Kürzel im Schema anklicken."))),
      h("tfoot", {}, h("tr", {}, h("td", { colspan: 3 }, "Summe"), h("td", { class: "zahl" }, euro(p.summe_cent)), h("td")))),
    h("footer", {},
      h("button", { class: "haupt", onclick: () => { Z.planId = p.id; Z.modus = "plan"; Z.reiter = "zahnschema"; Z.neuZeichnen(); } }, "Bearbeiten"),
      h("button", { onclick: () => vorschau(`Heilkostenplan ${p.nr}`, `/ordi/patienten/${Z.pid}/plaene/${p.id}/druck`) }, "Drucken"),
      h("button", { onclick: () => neuerPlan(p.id) }, "Als Variante kopieren"),
      h("button", { onclick: () => frage("Heilkostenplan löschen?", `„${p.name}“ wird aus der Planung entfernt. Übernommene Leistungen bleiben in der Kartei.`, "Löschen", () => schreibe("PATCH", `/ordi/plaene/${p.id}`, { loeschen: true }, "Gelöscht")) }, "Löschen")));
  return h("div", { class: "ansicht rollen" }, h("div", { class: "kopfzeile" }, h("h1", {}, "Heilkostenpläne"), h("button", { class: "haupt", onclick: () => neuerPlan() }, "Neuer HK Plan")),
    Z.akte.plaene.length ? h("div", { class: "hkp-karten" }, Z.akte.plaene.map(karte)) : h("p", { class: "leer" }, "Für diese Person gibt es noch keinen Heilkostenplan."));
}

// ── Honorarnote ──────────────────────────────────────────────────────────
export function honorarnote() {
  const offen = Z.akte.kartei.filter((k) => k.art === "leistung" && k.abrechnung === "P" && !k.rechnung_id && k.quelle !== "import"); // Altes ist in Softdent verrechnet
  if (!offen.length) return melde("Es gibt keine offenen Privatleistungen", "fehler");
  const summe = h("b", {});
  const rechne = (d) => { summe.textContent = `${euro(offen.filter((k) => d.querySelector(`[value="${k.id}"]`).checked).reduce((s, k) => s + k.betrag_cent, 0))} €`; };
  const inhalt = h("div", { onchange: () => rechne(inhalt) },
    h("table", { class: "liste" }, h("thead", {}, h("tr", {}, ["", "Datum", "Zahn", "Leistung", "Honorar"].map((x) => h("th", {}, x)))), h("tbody", {}, offen.map((k) => h("tr", {},
      h("td", {}, h("input", { type: "checkbox", value: k.id, checked: k.betrag_cent > 0, disabled: k.betrag_cent <= 0, "aria-label": `${k.text} verrechnen` })), h("td", {}, tag(k.datum)), h("td", {}, `${k.zahn} ${k.flaechen}`), h("td", {}, k.text), h("td", { class: "zahl" }, k.betrag_cent ? euro(k.betrag_cent) : "Preis fehlt"))))),
    h("p", { class: "zahl" }, "Summe ", summe),
    offen.some((k) => !k.betrag_cent) && h("p", { class: "hinweis" }, "Leistungen ohne Preis: Zeile in der Kartei doppelklicken und das Honorar eintragen."));
  rechne(inhalt);
  fenster("Honorarnote erstellen", inhalt, [["Honorarnote erstellen", async (d) => {
    const ids = [...d.querySelectorAll("tbody input:checked")].map((x) => x.value);
    const r = await schreibe("POST", `/ordi/patienten/${Z.pid}/rechnungen`, { kartei_ids: ids });
    if (!r) return false;
    vorschau("Honorarnote", `/ordi/rechnungen/${r.id}/druck`);
  }], ["Abbrechen"]], { klasse: "mittel" });
}

export async function oeffne(pid, reiter = "zahnschema") {
  if (await tun(() => akteLaden(pid))) { Z.reiter = reiter; Z.neuZeichnen(); }
}
export { name };
