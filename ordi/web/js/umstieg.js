// Umstieg von Softdent: Listen hineinziehen, Probe ansehen, übernehmen. Danach die Dokumente.
import { DEMO, Z, api, frage, h, melde, tun } from "./kern.js";

const ARTEN = { patient: "Patient:innen", kartei: "Kartei", termin: "Termine", leistung: "Leistungen und Preise" };
const FELDNAME = {
  nr: "Patientennummer", svnr: "SVNR", nachname: "Nachname", vorname: "Vorname", geburtsdatum: "Geburtsdatum", titel: "Titel", anrede: "Anrede", strasse: "Straße", plz: "PLZ", ort: "Ort", land: "Land", telefon: "Telefon", mobil: "Mobil", email: "E-Mail", versicherung: "Versicherung", versichert_bei: "Versichert bei", zusatzversicherung: "Zusatzversicherung", beruf: "Beruf", zuweiser: "Zuweiser", hausarzt: "Hausarzt", warnhinweis: "Warnhinweis", allergien: "Allergien", medikamente: "Medikamente", erkrankungen: "Erkrankungen", notiz: "Notiz", recall_am: "Recall",
  datum: "Datum", zahn: "Zahn", flaechen: "Flächen", code: "Kürzel", text: "Behandlung", begruendung: "Begründung", betrag: "Honorar", abrechnung: "Kasse oder privat", behandler: "Behandler:in", von: "Beginn", bis: "Ende", dauer: "Dauer", raum: "Raum", art: "Terminart", name: "Bezeichnung", preis: "Preis",
};
const zahl = (n) => n.toLocaleString("de-AT");

// Bleibt beim Wechsel der Ansicht stehen, bis die Seite neu geladen wird. Nur im Arbeitsspeicher.
let dateien = [], wahl = {}, dokumente = [], ordnerIstNummer = false;

async function sende(probe) {
  const f = new FormData();
  dateien.forEach((d) => f.append("dateien", d, d.name));
  f.append("wahl", JSON.stringify(wahl)); f.append("probe", String(probe));
  return tun(() => api("POST", "/ordi/umstieg/dateien", f));
}

/** Eine Liste mit Zahlen, Hinweisen und der Zuordnung der Spalten. */
function karte(x, felder, neuPruefen) {
  const setze = (art, zuordnung) => { wahl[x.datei] = { art, ...(zuordnung && { zuordnung }) }; neuPruefen(); };
  const frei = x.spalten.map((_, i) => i).filter((i) => !Object.values(x.zuordnung).includes(i) && x.spalten[i]);
  const spalte = (i) => h("select", { "aria-label": `Spalte ${x.spalten[i]}`, onchange: (e) => {
    const z = Object.fromEntries(Object.entries(x.zuordnung).filter(([, j]) => j !== i));
    if (e.target.value) z[e.target.value] = i;
    setze(x.art, z);
  } }, h("option", { value: "" }, "nicht übernehmen"), felder[x.art].map((f) => h("option", { value: f, selected: x.zuordnung[f] === i }, FELDNAME[f])));
  return h("section", { class: "umstieg-karte" },
    h("header", {}, h("b", {}, x.datei),
      h("select", { "aria-label": `Inhalt von ${x.datei}`, onchange: (e) => setze(e.target.value) }, !x.art && h("option", { value: "" }, "Was ist das?"), Object.entries(ARTEN).map(([w, t]) => h("option", { value: w, selected: w === x.art }, t))),
      h("button", { type: "button", "aria-label": `${x.datei} entfernen`, onclick: () => { dateien = dateien.filter((d) => d.name !== x.datei); delete wahl[x.datei]; neuPruefen(); } }, "✕")),
    x.fehlt ? h("p", { class: "hinweis" }, x.art ? `Bitte unten zuordnen: ${x.fehlt}` : "Der Inhalt wurde nicht erkannt. Bitte oben auswählen.")
      : h("p", { class: "umstieg-zahlen" }, [["neu", x.neu], ["geändert", x.geaendert], ["unverändert", x.gleich], ["storniert", x.entfallen], ["mit Fehler", x.fehler_anzahl]].filter(([t, n]) => n || t === "neu").map(([t, n]) => h("span", { class: t === "mit Fehler" ? "schlecht" : "" }, h("b", {}, zahl(n)), ` ${t}`))),
    x.hinweise.map((t) => h("p", { class: "hinweis" }, t)),
    x.fehler.length > 0 && h("details", {}, h("summary", {}, `Nicht übernommene Zeilen: ${zahl(x.fehler_anzahl)}`), h("ul", {}, x.fehler.map((t) => h("li", {}, t)), x.fehler_anzahl > x.fehler.length && h("li", {}, "…"))),
    x.art && h("details", { open: !!x.fehlt }, h("summary", {}, frei.length ? `Spalten (nicht übernommen: ${frei.map((i) => x.spalten[i]).join(", ")})` : "Spalten"),
      h("div", { class: "tabelle" }, h("table", { class: "liste" }, h("thead", {}, h("tr", {}, x.spalten.map((s) => h("th", {}, s))), h("tr", {}, x.spalten.map((_, i) => h("th", {}, spalte(i))))),
        h("tbody", {}, x.beispiel.map((z) => h("tr", {}, x.spalten.map((_, i) => h("td", {}, z[i] ?? "")))))))));
}

function listen(nachUebernahme) {
  const erg = h("div", { "aria-live": "polite" });
  let lauf = 0;
  const pruefe = async () => {
    const n = ++lauf;
    if (!dateien.length) return erg.replaceChildren();
    erg.replaceChildren(h("p", { class: "leer" }, "Wird geprüft …"));
    const r = await sende(true);
    if (n !== lauf) return;
    if (!r) { dateien = []; wahl = {}; return erg.replaceChildren(h("p", { class: "leer" }, "Bitte die Dateien noch einmal wählen.")); }
    const offen = r.dateien.some((x) => x.fehlt), menge = r.dateien.reduce((s, x) => s + x.neu + x.geaendert + x.entfallen, 0);
    const knopf = h("button", { class: "haupt", disabled: offen || !menge, onclick: async () => {
      knopf.disabled = true; knopf.textContent = "Wird übernommen …";
      const e = await sende(false);
      if (!e) return pruefe();
      dateien = []; wahl = {};
      const summe = e.dateien.map((x) => `${ARTEN[x.art]}: ${zahl(x.neu)} neu, ${zahl(x.geaendert)} geändert`).join(" · ");
      erg.replaceChildren(h("p", { class: "umstieg-fertig" }, `Übernommen. ${summe}`));
      nachUebernahme();
    } }, "Jetzt übernehmen");
    erg.replaceChildren(h("h3", {}, "Probe, noch ist nichts gespeichert"), ...r.dateien.map((x) => karte(x, r.felder, pruefe)),
      h("div", { class: "knoepfe" }, knopf, h("span", {}, offen ? "Zuerst die offenen Zuordnungen ergänzen." : menge ? "Alles in einem Schritt. Bei einem Fehler wird nichts gespeichert." : "Alles ist schon übernommen.")));
  };
  const dazu = (l) => {
    for (const d of l) dateien = [...dateien.filter((x) => x.name !== d.name), d];
    pruefe();
  };
  const feld = h("input", { type: "file", multiple: true, accept: ".csv,.txt,.xlsx", hidden: true, onchange: (e) => { dazu([...e.target.files]); e.target.value = ""; } });
  if (dateien.length) queueMicrotask(pruefe);
  return [h("div", { class: "umstieg-ablage", ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); dazu([...e.dataTransfer.files]); } },
    h("b", {}, "Listen aus Softdent hierher ziehen"), h("span", {}, "Excel oder CSV, mehrere auf einmal, in beliebiger Reihenfolge"),
    h("div", { class: "knoepfe" }, h("button", { onclick: () => feld.click() }, "Dateien wählen"), DEMO && h("button", { onclick: () => dazu(beispiele()) }, "Beispiellisten verwenden")), feld), erg];
}

const beispiele = () => [["Patienten.csv", "PatNr;Nachname;Vorname\n"], ["Kartei.csv", "PatNr;Datum;Code\n"], ["Termine.csv", "PatNr;Datum;Von\n"]].map(([n, t]) => new File([t], n, { type: "text/csv" }));

function dokumententeil(nachUebernahme) {
  const erg = h("div", { "aria-live": "polite" });
  const pfad = (d) => d.webkitRelativePath || d.name;
  const pruefe = async () => {
    if (!dokumente.length) return;
    erg.replaceChildren(h("p", { class: "leer" }, "Wird zugeordnet …"));
    const r = await tun(() => api("POST", "/ordi/umstieg/dokumente/pruefen", { pfade: dokumente.map(pfad), ordner_ist_nummer: ordnerIstNummer }));
    if (!r) return erg.replaceChildren();
    const gut = dokumente.map((d, i) => [d, r[i]]).filter(([, p]) => p), rest = dokumente.filter((_, i) => !r[i]);
    const los = async () => {
      let neu = 0; const fehler = [], balken = h("progress", { max: gut.length, value: 0 });
      erg.replaceChildren(h("p", {}, "Dokumente werden übernommen. Bitte dieses Fenster offen lassen."), balken);
      for (const [d, p] of gut) {
        const f = new FormData();
        f.append("datei", d, d.name); f.append("patient_id", p.id); f.append("pfad", pfad(d)); f.append("datum", new Date(d.lastModified).toISOString().slice(0, 10));
        try { if ((await api("POST", "/ordi/umstieg/dokumente", f)).neu) neu++; } catch (e) { fehler.push(`${pfad(d)}: ${e.message}${e.nummer ? ` (${e.nummer})` : ""}`); if (!Z.token && !DEMO) return; }
        balken.value++;
      }
      dokumente = [];
      erg.replaceChildren(h("p", { class: "umstieg-fertig" }, `${zahl(neu)} Dokumente übernommen, ${zahl(gut.length - neu - fehler.length)} waren schon da.`), fehler.length > 0 && h("ul", {}, fehler.slice(0, 50).map((t) => h("li", {}, t))) || "");
      nachUebernahme();
    };
    erg.replaceChildren(h("p", {}, h("b", {}, `${zahl(gut.length)} von ${zahl(dokumente.length)}`), " Dokumenten sind sicher zugeordnet."),
      gut.length ? h("details", {}, h("summary", {}, "Stichprobe ansehen"), h("table", { class: "liste" }, h("tbody", {}, gut.slice(0, 30).map(([d, p]) => h("tr", {}, h("td", {}, pfad(d)), h("td", {}, `→ ${p.nr} ${p.name}`)))))) : "",
      rest.length ? h("details", {}, h("summary", {}, `${zahl(rest.length)} ohne eindeutige Person bleiben liegen`), h("ul", {}, rest.slice(0, 50).map((d) => h("li", {}, pfad(d))))) : "",
      gut.length ? h("button", { class: "haupt", onclick: los }, `${zahl(gut.length)} Dokumente übernehmen`) : "");
  };
  const feld = h("input", { type: "file", multiple: true, webkitdirectory: true, hidden: true, onchange: (e) => { dokumente = [...e.target.files]; pruefe(); } });
  return [h("p", {}, "Den Ordner mit Röntgenbildern, Befunden und Briefen wählen. Zugeordnet wird nur, wenn Patientennummer und Nachname im Datei- oder Ordnernamen stehen."),
    h("div", { class: "knoepfe" }, h("button", { onclick: () => (DEMO ? melde("Dokumente übernimmt nur der echte Server", "fehler") : feld.click()) }, "Ordner wählen"),
      h("label", { class: "haken" }, h("input", { type: "checkbox", checked: ordnerIstNummer, onchange: (e) => {
        const an = e.target;
        if (!an.checked) { ordnerIstNummer = false; return pruefe(); }
        an.checked = false;
        frage("Ordnername ist die Patientennummer?", "Nur einschalten, wenn jeder Ordner, der bloß aus einer Zahl besteht, eine Patientennummer ist. Jahresordner wie 2024 würden sonst bei der falschen Person landen.", "Ja, das ist so", () => { ordnerIstNummer = an.checked = true; pruefe(); }, "haupt");
      } }), "Ordnername ist die Patientennummer")), feld, erg];
}

export async function umstiegAnsicht() {
  const schritte = h("ol", { class: "umstieg-schritte" });
  const zeigeStand = async () => {
    const s = await api("GET", "/ordi/umstieg");
    const schritt = (fertig, titel, text) => h("li", { class: fertig ? "fertig" : "" }, h("b", {}, titel), h("span", {}, text));
    schritte.replaceChildren(
      schritt(s.aerzte > 0, "Team", s.aerzte ? "angelegt" : "zuerst Ärzt:innen unter „Personen“ anlegen, mit den Kürzeln aus Softdent"),
      schritt(s.leistung > 0 && !s.ohne_preis, "Leistungen", s.ohne_preis ? `${zahl(s.ohne_preis)} Privatleistungen ohne Preis` : "alle mit Preis"),
      schritt(s.patient > 0, "Patient:innen", `${zahl(s.patient)} übernommen`), schritt(s.kartei > 0, "Kartei", `${zahl(s.kartei)} Zeilen übernommen`),
      schritt(s.termin > 0, "Termine", `${zahl(s.termin)} übernommen`), schritt(s.dokument > 0, "Dokumente", `${zahl(s.dokument)} übernommen`));
  };
  await zeigeStand();
  const danach = () => tun(async () => { Z.start = await api("GET", "/ordi/start"); await zeigeStand(); });
  return [schritte, h("h2", {}, "Listen"), listen(danach),
    h("p", { class: "leise" }, "Beliebig oft wiederholbar: Beim nächsten Mal kommen nur die Unterschiede. Was hier geändert wurde, bleibt. Alte Leistungen kommen nicht noch einmal auf eine Honorarnote."),
    h("h2", {}, "Dokumente"), dokumententeil(danach)];
}
