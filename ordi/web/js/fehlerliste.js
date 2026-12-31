// Verwaltung › Fehler: gesammelte Fehler, Codes nachschlagen, Bericht zum Weitergeben.
import { DEMO, Z, api, fenster, h, melde, tun } from "./kern.js";

const zeitpunkt = (t) => new Date(t).toLocaleString("de-AT", { dateStyle: "short", timeStyle: "short" });
const QUELLE = { server: "Server", hintergrund: "Hintergrunddienst", oberflaeche: "Arbeitsplatz" };
const STUFE = { hinweis: "Bedienung", warnung: "Warnung", fehler: "Fehler" };
let codes = null, suche = "", erledigte = false;

/** Bericht ohne Patientendaten, zum Kopieren in eine Nachricht oder nach GitHub. */
export function bericht(f) {
  return [`${f.nummer} ${f.titel}`, `Quelle: ${QUELLE[f.quelle]}${f.typ ? `, ${f.typ}` : ""}`, f.aufruf && `Aufruf: ${f.aufruf}`, f.ort && `Stelle: ${f.ort}`,
    `Anzahl: ${f.anzahl}, zuerst ${f.zuerst}, zuletzt ${f.zuletzt}`, `Version: ${f.version}`, f.vorfaelle.length > 0 && `Vorfälle: ${f.vorfaelle.slice(0, 5).map((v) => v.vorfall).join(", ")}`,
    f.spur.length > 0 && `Spur:\n${f.spur.map((z) => `  ${z}`).join("\n")}`].filter(Boolean).join("\n");
}

/** „2104“, „oh-2104“, eine Vorfallnummer oder ein Wort aus dem Text. */
export function passt(eintrag, text) {
  const t = text.trim().toLowerCase();
  if (!t) return true;
  if (/^(oh-?)?\d{1,4}$/.test(t)) return eintrag.nummer.slice(3).startsWith(t.replace(/^oh-?/, ""));
  return eintrag.titel.toLowerCase().includes(t) || (eintrag.vorfaelle ?? []).some((v) => v.vorfall.toLowerCase() === t);
}

function zeige(f) {
  const text = bericht(f);
  const d = fenster(`${f.nummer} ${f.titel}`, [h("p", {}, h("b", {}, "Was tun: "), f.hilfe),
    h("h3", {}, "Letzte Vorfälle"), h("table", { class: "liste" }, h("tbody", {}, f.vorfaelle.map((v) => h("tr", {}, h("td", { class: "kuerzel" }, v.vorfall), h("td", {}, zeitpunkt(v.zeitpunkt)), h("td", {}, v.platz || QUELLE[f.quelle]))))),
    h("h3", {}, "Bericht zum Weitergeben"), h("p", { class: "klein" }, "Enthält keine Patientendaten und keine Eingaben."), h("pre", { class: "bericht", tabindex: 0 }, text)],
  [["Bericht kopieren", async () => {
    try { await navigator.clipboard.writeText(text); melde("Bericht kopiert"); } catch { getSelection().selectAllChildren(d.querySelector(".bericht")); melde("Bitte mit Strg+C kopieren"); }
    return false;
  }], [f.status === "offen" ? "Erledigt" : "Wieder öffnen", async () => {
    if (!(await tun(() => api("POST", `/ordi/fehler/${f.id}/erledigt`, { erledigt: f.status === "offen" }), "Gespeichert"))) return false;
    Z.neuZeichnen();
  }], ["Schließen"]], { klasse: "mittel" });
}

export async function fehlerAnsicht() {
  const [liste] = await Promise.all([api("GET", "/ordi/fehler"), codes ?? api("GET", "/ordi/fehlercodes").then((c) => { codes = c; })]);
  const offen = liste.filter((f) => f.status === "offen").length;
  if (offen !== Z.start.offene_fehler) { Z.start.offene_fehler = offen; Z.neuZeichnen(); }
  const tabelle = h("div"), nachschlagen = h("div");
  const zeichne = () => {
    const l = liste.filter((f) => (erledigte || f.status === "offen") && passt(f, suche));
    tabelle.replaceChildren(h("table", { class: "liste klickbar" }, h("thead", {}, h("tr", {}, ["Code", "Was", "Wo", "Anzahl", "Zuletzt"].map((t) => h("th", {}, t)))), h("tbody", {}, l.map((f) => h("tr", { tabindex: 0, class: f.status === "erledigt" ? "vorbei" : "", onclick: () => zeige(f), onkeydown: (e) => { if (e.key === "Enter") zeige(f); } },
      h("td", { class: "kuerzel" }, f.nummer), h("td", {}, f.titel, f.wieder && h("span", { class: "marke rot" }, "wieder da"), f.status === "erledigt" && h("span", { class: "marke" }, "erledigt")), h("td", {}, QUELLE[f.quelle]), h("td", { class: "zahl" }, f.anzahl), h("td", {}, zeitpunkt(f.zuletzt)))),
    !l.length && h("tr", {}, h("td", { colspan: 5, class: "leer" }, suche.trim() ? "Dazu ist nichts gespeichert." : "Keine offenen Fehler.")))));
    const treffer = suche.trim() ? codes.filter((c) => passt(c, suche)) : codes;
    nachschlagen.replaceChildren(h("details", { open: !!suche.trim() }, h("summary", {}, suche.trim() ? `Codes dazu (${treffer.length})` : `Alle ${codes.length} Codes`), h("table", { class: "liste" }, h("tbody", {}, treffer.map((c) => h("tr", {}, h("td", { class: "kuerzel" }, c.nummer), h("td", {}, h("b", {}, c.titel), h("br"), c.hilfe), h("td", {}, STUFE[c.stufe])))))));
  };
  zeichne();
  return [h("p", {}, "Störungen am Server und an den Arbeitsplätzen. Alles bleibt in der Ordination, Patientendaten stehen hier nie."),
    h("div", { class: "kopfzeile" }, h("input", { type: "search", value: suche, placeholder: "Code oder Vorfallnummer", "aria-label": "Code oder Vorfallnummer", oninput: (e) => { suche = e.target.value; zeichne(); } }),
      h("label", { class: "haken" }, h("input", { type: "checkbox", checked: erledigte, onchange: (e) => { erledigte = e.target.checked; zeichne(); } }), "Erledigte zeigen"),
      (Z.start.testmodus || DEMO) && h("button", { onclick: async () => { await tun(() => api("POST", "/ordi/test/fehler")); Z.neuZeichnen(); } }, "Testfehler auslösen")),
    tabelle, h("h2", {}, "Codes nachschlagen"), nachschlagen];
}
