// Vorschläge aus dem freigegebenen Gespräch: Befund, Heilkostenplan, Folgetermin. Übernommen wird nur per Klick.
import { Z, api, euro, feld, h, melde, plusTage, schreibe, tag, tun, werte, wochentag } from "./kern.js";
import { MIT_FLAECHE, STATUS } from "./kartei.js";

const FORMEN = { befund, plan, termin };
const TITEL = { befund: "Befund ins Zahnschema", plan: "Heilkostenplan", termin: "Folgetermin" };
let freieZeiten = {}; // je Vorschlag, damit das Neuzeichnen nicht jedes Mal neu sucht

const annehmen = (v, daten, text) => schreibe("POST", `/ordi/vorschlaege/${v.id}/annehmen`, daten, text);

export function vorschlagKarte() {
  const l = Z.akte.vorschlaege ?? [];
  if (!l.length) { freieZeiten = {}; return null; }
  return h("section", { class: "karte vorschlaege" }, h("h2", {}, "Vorschläge aus dem Gespräch"), h("p", { class: "klein" }, "Übernommen wird nur, was Sie anklicken. Alle Angaben lassen sich vorher ändern."),
    l.map((v) => h("form", { class: "vorschlag", "data-art": v.art, onsubmit: (e) => e.preventDefault() },
      h("div", { class: "kopfzeile" }, h("h3", {}, TITEL[v.art]), h("small", {}, `Gespräch vom ${tag(v.datum)}`)),
      v.darf ? FORMEN[v.art](v) : h("p", { class: "hinweis" }, "Darüber entscheidet die Ärztin oder der Arzt."),
      v.darf && h("button", { type: "button", class: "verwerfen", onclick: () => schreibe("POST", `/ordi/vorschlaege/${v.id}/verwerfen`, null, "Vorschlag verworfen") }, "Verwerfen"))));
}

function befund(v) {
  const k = h("div", {}, h("p", { class: "gesagt" }, `„${v.text}“`), h("div", { class: "felder" }, feld("Zahn", "zahn", v.zahn, "text", { maxlength: 2, inputmode: "numeric" }), feld("Flächen", "flaechen", v.flaechen, "text", { maxlength: 6 }), feld("Befund", "code", v.code, "select", { auswahl: STATUS })),
    h("button", { type: "button", class: "haupt", onclick: () => { const w = werte(k); annehmen(v, { status: { ...w, flaechen: MIT_FLAECHE.includes(w.code) ? w.flaechen : "" } }, "Ins Zahnschema übernommen"); } }, "Ins Zahnschema"));
  return k;
}

function plan(v) {
  const katalog = Z.start.katalog.filter((l) => l.aktiv);
  const zeilen = v.positionen.map((p) => {
    const passend = p.codes.map((c) => katalog.find((l) => l.code === c)).filter(Boolean);
    const punkt = (l) => h("option", { value: l.code, selected: passend.length === 1 && l === passend[0] }, `${l.code}  ${l.name}`);
    const preis = h("td", { class: "zahl" });
    const wahl = h("select", { name: "code", "aria-label": `Leistung für ${p.text}`, onchange: () => rechne() }, h("option", { value: "" }, "Bitte wählen"), passend.length > 0 && h("optgroup", { label: "Passt zum Gespräch" }, passend.map(punkt)), h("optgroup", { label: "Alle Leistungen" }, katalog.filter((l) => !passend.includes(l)).map(punkt)));
    const haken = h("input", { type: "checkbox", name: "dabei", checked: !p.alternative, "aria-label": `${p.text} übernehmen`, onchange: () => rechne() });
    const tr = h("tr", {}, h("td", {}, haken), h("td", {}, p.text, p.alternative && h("span", { class: "marke" }, "Alternative")), h("td", {}, h("input", { class: "klein", name: "zahn", value: p.zahn, maxlength: 2, "aria-label": "Zahn", placeholder: "Zahn" }), h("input", { class: "klein", name: "flaechen", value: p.flaechen, maxlength: 6, "aria-label": "Flächen", placeholder: "Fl." })), h("td", {}, wahl), preis);
    return { tr, haken, preis, wahl, leistung: () => katalog.find((l) => l.code === wahl.value) };
  });
  const summe = h("b");
  const rechne = () => {
    zeilen.forEach((z) => { z.preis.textContent = z.leistung() ? `${euro(z.leistung().preis_cent)} €` : ""; });
    summe.textContent = `${euro(zeilen.filter((z) => z.haken.checked).reduce((s, z) => s + (z.leistung()?.preis_cent ?? 0), 0))} €`;
  };
  rechne();
  return h("div", {}, h("table", { class: "liste" }, h("tbody", {}, zeilen.map((z) => z.tr)), h("tfoot", {}, h("tr", {}, h("td", { colspan: 4 }, "Summe nach Leistungskatalog"), h("td", { class: "zahl" }, summe)))),
    h("button", { type: "button", class: "haupt", onclick: async () => {
      const dabei = zeilen.filter((z) => z.haken.checked);
      if (!dabei.length) return melde("Bitte mindestens eine Leistung anhaken", "fehler");
      if (dabei.some((z) => !z.wahl.value)) return melde("Bitte bei jeder angehakten Zeile die Leistung wählen", "fehler");
      await annehmen(v, { positionen: dabei.map((z) => { const { dabei: _, ...w } = werte(z.tr); return w; }) }, "Heilkostenplan angelegt");
    } }, "Heilkostenplan anlegen"));
}

function termin(v) {
  const heute = Z.start.heute, arten = Z.start.terminarten;
  const zeiten = h("div", { class: "freie", "aria-live": "polite" });
  const schon = Z.akte.termine.filter((t) => t.datum > heute).at(-1);
  const k = h("div", {}, h("p", { class: "gesagt" }, `„${[v.wann, v.zweck].filter(Boolean).join(", ")}“`), schon && h("p", { class: "hinweis" }, `Es gibt schon einen Termin am ${tag(schon.datum)} um ${schon.von}: ${schon.titel}.`),
    h("div", { class: "felder" }, feld("Grund", "art_id", v.art_id, "select", { auswahl: arten.map((a) => [a.id, a.name]) }), feld("Dauer in Minuten", "dauer", v.dauer, "number", { min: 5, max: 600, step: 5 }), feld("Ab", "ab", v.von && v.von > heute ? v.von : plusTage(heute, 1), "date", { min: heute }), feld("Raum", "raum_id", v.raum_id, "select", { auswahl: [["", "alle"], ...Z.start.raeume.map((r) => [r.id, r.name])] })), zeiten);
  const zeige = (l, w) => zeiten.replaceChildren(...(l.length ? l.slice(0, 6).map((f) => h("button", { type: "button", onclick: async () => {
    await annehmen(v, { termin: { ...f, art_id: w.art_id, behandler_id: v.behandler_id, notiz: v.zweck } }, `Termin am ${tag(f.datum)} um ${f.von} eingetragen`);
  } }, h("b", {}, `${wochentag(f.datum)} ${tag(f.datum)}`), ` ${f.von} · ${Z.start.raeume.find((r) => r.id === f.raum_id)?.name}`)) : [h("p", { class: "leer" }, "Ab diesem Tag ist nichts frei.")]));
  const suche = async () => {
    const w = werte(k);
    if (!w.ab || !w.dauer) return;
    const l = await tun(() => api("GET", `/ordi/freie-termine?${new URLSearchParams({ dauer: w.dauer, ab: w.ab, raum_id: w.raum_id, behandler_id: v.behandler_id, tage: "01234" })}`));
    if (l) { freieZeiten[v.id] = [l, w]; zeige(l, w); }
  };
  k.addEventListener("change", (e) => {
    if (e.target.name === "art_id") k.querySelector("[name=dauer]").value = arten.find((a) => a.id === e.target.value).dauer_min;
    suche();
  });
  if (freieZeiten[v.id]) {
    const [l, w] = freieZeiten[v.id];
    for (const n of ["art_id", "dauer", "ab", "raum_id"]) k.querySelector(`[name=${n}]`).value = w[n];
    zeige(l, w);
  } else suche();
  return k;
}

