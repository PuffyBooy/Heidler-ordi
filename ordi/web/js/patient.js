// Suche, Stammdaten, Finanz, Dokumente, Patiententermine, Paro und KFO.
import { DEMO, Z, api, alter, cent, euro, feld, fenster, frage, h, hat, melde, name, schreibe, tag, tun, vorschau, werte } from "./kern.js";
import { oeffne, honorarnote } from "./kartei.js";
import { REIHEN } from "./eingabe.js";
import { terminFenster } from "./kalender.js";

// ── Suche ────────────────────────────────────────────────────────────────
let suchwort = "", archiv = false, laufend = 0;

export function sucheAnsicht() {
  const koerper = h("tbody");
  const anzahl = h("span", { class: "anzahl", role: "status" });
  let geladen; // wird wahr, sobald die Liste zum getippten Suchwort passt
  const lade = () => (geladen = hole());
  const hole = async () => {
    const nr = ++laufend;
    const liste = await tun(() => api("GET", `/ordi/patienten?suche=${encodeURIComponent(suchwort)}&archiv=${archiv}`));
    if (!liste || nr !== laufend) return false;
    anzahl.textContent = liste.length === 200 ? "erste 200 Treffer" : `${liste.length} Treffer`;
    koerper.replaceChildren(...(liste.length ? liste.map((p, i) => h("tr", { class: i === 0 ? "erste" : "", tabindex: 0, onclick: () => oeffne(p.id), onkeydown: (e) => { if (e.key === "Enter") oeffne(p.id); if (e.key === "ArrowDown") { e.preventDefault(); e.target.nextSibling?.focus(); } if (e.key === "ArrowUp") { e.preventDefault(); (e.target.previousSibling ?? feldSuche).focus(); } } },
      h("td", { class: "zahl" }, p.nr), h("td", {}, h("b", {}, p.nachname), " ", p.vorname, p.warnhinweis && h("span", { class: "marke rot", title: "Medizinische Hinweise vorhanden" }, "!"), p.archiviert && h("span", { class: "marke" }, "Archiv")), h("td", {}, tag(p.geburtsdatum)), h("td", {}, p.svnr), h("td", {}, p.telefon), h("td", {}, p.ort), h("td", {}, p.versicherung)))
      : [h("tr", {}, h("td", { colspan: 7, class: "leer" }, suchwort ? "Niemand gefunden. Schreibweise prüfen oder neu anlegen." : "Noch keine Patient:innen angelegt."))]));
    return true;
  };
  // Wer schnell tippt und Enter drückt, darf nicht die erste Person der alten Liste öffnen
  const ersteZeile = async () => ((await geladen) && feldSuche.isConnected ? koerper.querySelector("tr[tabindex]") : null);
  const feldSuche = h("input", { type: "search", value: suchwort, placeholder: "Name, Patientennummer, Geburtsdatum, SVNR oder Telefon", "aria-label": "Patient:innen suchen", oninput: (e) => { suchwort = e.target.value; lade(); }, onkeydown: async (e) => {
    if (e.key === "Enter") (await ersteZeile())?.click();
    if (e.key === "ArrowDown") { e.preventDefault(); (await ersteZeile())?.focus(); }
  } });
  lade();
  queueMicrotask(() => { if (!document.querySelector("dialog[open]")) feldSuche.select(); });
  return h("div", { class: "ansicht rollen" },
    h("div", { class: "suchzeile" }, feldSuche, anzahl, h("label", { class: "haken" }, h("input", { type: "checkbox", checked: archiv, onchange: (e) => { archiv = e.target.checked; lade(); } }), "mit Archiv"), h("button", { class: "haupt", onclick: neuePerson }, "Neue Patient:in")),
    h("div", { class: "tabelle" }, h("table", { class: "klickbar" }, h("thead", {}, h("tr", {}, ["Nr.", "Name", "Geboren", "SVNR", "Telefon", "Ort", "Versicherung"].map((x) => h("th", {}, x)))), koerper)));
}

function neuePerson() {
  fenster("Neue Patient:in", h("div", { class: "felder" }, feld("Nachname", "nachname", "", "text", { required: true, autofocus: true }), feld("Vorname", "vorname"), feld("Geburtsdatum", "geburtsdatum", "", "date", { max: Z.start.heute }), feld("SVNR", "svnr", "", "text", { inputmode: "numeric" }), feld("Mobil", "mobil"), feld("Versicherung", "versicherung"), feld("SMS-Erinnerung: Einwilligung vom", "sms_einwilligung", "", "date", { max: Z.start.heute })), [["Anlegen", async (d) => {
    const p = await tun(() => api("POST", "/ordi/patienten", werte(d)), "Angelegt");
    if (!p) return false;
    oeffne(p.id, "stammdaten");
  }], ["Abbrechen"]]);
}

// ── Stammdaten ───────────────────────────────────────────────────────────
export function stammdatenAnsicht() {
  const p = Z.akte.patient;
  const f = h("form", { class: "ansicht rollen stamm", onsubmit: async (e) => {
    e.preventDefault();
    await schreibe("PUT", `/ordi/patienten/${p.id}`, { stand: p.stand, daten: werte(f) }, "Stammdaten gespeichert");
  } },
  h("div", { class: "kopfzeile" }, h("h1", {}, "Stammdaten"), h("button", { class: "haupt" }, "Speichern")),
  h("fieldset", {}, h("legend", {}, "Person"), h("div", { class: "felder" }, feld("Nachname", "nachname", p.nachname, "text", { required: true }), feld("Vorname", "vorname", p.vorname), feld("Titel", "titel", p.titel), feld("Anrede", "anrede", p.anrede, "select", { auswahl: [["", ""], ["Frau", "Frau"], ["Herr", "Herr"], ["Familie", "Familie"]].concat(["", "Frau", "Herr", "Familie"].includes(p.anrede) ? [] : [[p.anrede, p.anrede]]) }), feld("Geburtsdatum", "geburtsdatum", p.geburtsdatum, "date", { max: Z.start.heute }), feld("Beruf", "beruf", p.beruf))),
  h("fieldset", {}, h("legend", {}, "Adresse und Kontakt"), h("div", { class: "felder" }, feld("Straße", "strasse", p.strasse), feld("PLZ", "plz", p.plz), feld("Ort", "ort", p.ort), feld("Land", "land", p.land), feld("Telefon", "telefon", p.telefon, "tel"), feld("Mobil", "mobil", p.mobil, "tel"), feld("E-Mail", "email", p.email, "email"), feld("SMS-Erinnerung: Einwilligung vom (leer = keine SMS)", "sms_einwilligung", p.sms_einwilligung, "date", { max: Z.start.heute }))),
  h("fieldset", {}, h("legend", {}, "Versicherung"), h("div", { class: "felder" }, feld("SVNR", "svnr", p.svnr), feld("Versicherung", "versicherung", p.versicherung), feld("Mitversichert bei", "versichert_bei", p.versichert_bei), feld("Zusatzversicherung", "zusatzversicherung", p.zusatzversicherung)),
    p.svnr_gueltig === false && h("p", { class: "hinweis" }, "Die Prüfziffer der SVNR stimmt nicht. Bitte mit der e-card vergleichen.")),
  h("fieldset", { class: "medizin" }, h("legend", {}, "Medizinische Hinweise (stehen immer links oben)"), h("div", { class: "felder" }, feld("Warnhinweis", "warnhinweis", p.warnhinweis, "text", { breit: true }), feld("Allergien", "allergien", p.allergien, "textarea"), feld("Medikamente", "medikamente", p.medikamente, "textarea"), feld("Erkrankungen", "erkrankungen", p.erkrankungen, "textarea"))),
  h("fieldset", {}, h("legend", {}, "Ordination"), h("div", { class: "felder" }, feld("Recall ab", "recall_am", p.recall_am, "date"), feld("Zuweiser", "zuweiser", p.zuweiser), feld("Hausarzt", "hausarzt", p.hausarzt), feld("Aufmerksam geworden durch", "herkunft", p.herkunft), feld("Rechnung an (falls abweichend, volle Adresse)", "rechnung_an", p.rechnung_an, "textarea"), feld("Notiz", "notiz", p.notiz, "textarea"), feld("Archiviert (in der Suche ausgeblendet)", "archiviert", p.archiviert, "checkbox"))));
  return f;
}

// ── Finanz ───────────────────────────────────────────────────────────────
const ZAHLARTEN = [["bankomat", "Bankomat"], ["bar", "Bar"], ["kreditkarte", "Kreditkarte"], ["ueberweisung", "Überweisung"]];

export function finanzAnsicht() {
  const { konto } = Z.akte;
  const zahlen = (r) => fenster(`Zahlung zu ${r.nr}`, h("div", { class: "felder" }, feld("Betrag in €", "betrag", euro(r.offen_cent), "text", { autofocus: true, inputmode: "decimal" }), feld("Zahlungsart", "art", "bankomat", "select", { auswahl: ZAHLARTEN }), feld("Datum", "datum", Z.start.heute, "date", { max: Z.start.heute }),
    h("p", { class: "hinweis breit" }, "Bar- und Kartenzahlungen brauchen weiterhin den Beleg aus der Registrierkasse. Hier wird nur das Konto ausgeglichen.")), [["Buchen", async (d) => {
    const w = werte(d), betrag_cent = cent(w.betrag);
    if (!betrag_cent) { melde("Bitte einen Betrag eingeben", "fehler"); return false; }
    return !!(await schreibe("POST", `/ordi/patienten/${Z.pid}/zahlungen`, { rechnung_id: r.id, art: w.art, datum: w.datum, betrag_cent }, "Zahlung gebucht"));
  }], ["Abbrechen"]]);
  return h("div", { class: "ansicht rollen" },
    h("div", { class: "kopfzeile" }, h("h1", {}, "Finanz"), h("span", { class: "kontostand" + (konto.saldo_cent < 0 ? " offen" : "") }, `Saldo ${euro(konto.saldo_cent)} €`), h("button", { class: "haupt", onclick: honorarnote }, "Honorarnote erstellen")),
    h("h2", {}, "Honorarnoten"),
    h("table", { class: "liste" }, h("thead", {}, h("tr", {}, ["Nummer", "Datum", "Fällig", "Betrag", "Offen", "Status", ""].map((x) => h("th", {}, x)))), h("tbody", {}, konto.rechnungen.map((r) => h("tr", {}, h("td", {}, r.nr), h("td", {}, tag(r.datum)), h("td", {}, tag(r.faellig_am)), h("td", { class: "zahl" }, euro(r.betrag_cent)), h("td", { class: "zahl" }, euro(r.offen_cent)), h("td", {}, h("span", { class: `status ${r.status}` }, r.status), r.mahnstufe ? ` · ${r.mahnstufe}× gemahnt` : ""),
      h("td", { class: "zahl" }, h("button", { onclick: () => vorschau(`${r.status === "Storno" ? "Storno" : "Honorarnote"} ${r.nr}`, `/ordi/rechnungen/${r.id}/druck`) }, "Ansehen"), r.offen_cent > 0 && h("button", { class: "haupt", onclick: () => zahlen(r) }, "Zahlung"), !["Storno", "storniert"].includes(r.status) && h("button", { onclick: () => frage(`Honorarnote ${r.nr} stornieren?`, "Es entsteht ein Stornobeleg mit eigener Nummer. Die Leistungen können danach neu verrechnet werden.", "Stornieren", async () => !!(await schreibe("POST", `/ordi/rechnungen/${r.id}/storno`, null, "Storniert"))) }, "Storno")))),
      !konto.rechnungen.length && h("tr", {}, h("td", { colspan: 7, class: "leer" }, "Noch keine Honorarnoten.")))),
    h("h2", {}, "Zahlungen"),
    h("table", { class: "liste" }, h("thead", {}, h("tr", {}, ["Datum", "Honorarnote", "Art", "Betrag", ""].map((x) => h("th", {}, x)))), h("tbody", {}, konto.zahlungen.map((z) => h("tr", { class: z.storniert ? "alt" : "" }, h("td", {}, tag(z.datum)), h("td", {}, z.rechnung_nr), h("td", {}, Object.fromEntries(ZAHLARTEN)[z.art]), h("td", { class: "zahl" }, euro(z.betrag_cent)), h("td", { class: "zahl" }, z.storniert ? "storniert" : h("button", { onclick: () => frage("Zahlung stornieren?", `${euro(z.betrag_cent)} € vom ${tag(z.datum)} werden zurückgenommen.`, "Stornieren", async () => !!(await schreibe("POST", `/ordi/zahlungen/${z.id}/storno`, null, "Zahlung storniert"))) }, "Storno")))),
      !konto.zahlungen.length && h("tr", {}, h("td", { colspan: 5, class: "leer" }, "Noch keine Zahlungen.")))));
}

// ── Dokumente ────────────────────────────────────────────────────────────
export function dokumenteAnsicht() {
  const kat = h("select", { "aria-label": "Kategorie" }, Z.start.kategorien.map((k) => h("option", {}, k)));
  const lade = async (dateien) => {
    for (const d of dateien) {
      const f = new FormData();
      f.append("datei", d); f.append("kategorie", kat.value);
      await schreibe("POST", `/ordi/patienten/${Z.pid}/dokumente`, f, `${d.name} abgelegt`);
    }
  };
  const wahl = h("input", { type: "file", multiple: true, hidden: true, onchange: (e) => lade(e.target.files) });
  const auf = async (d) => {
    const blob = await tun(() => api("GET", `/ordi/dokumente/${d.id}`, null, { roh: "blob" }));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const weg = () => URL.revokeObjectURL(url);
    if (d.typ.startsWith("image/")) fenster(d.name, h("img", { src: url, alt: d.name }), [["Schließen"]], { klasse: "gross", beimSchliessen: weg });
    else if (d.typ === "application/pdf") fenster(d.name, h("iframe", { class: "vorschau", src: url, title: d.name }), [["Schließen"]], { klasse: "gross", beimSchliessen: weg });
    else { h("a", { href: url, download: d.name }).click(); setTimeout(weg, 60000); }
  };
  const gruppen = Z.start.kategorien.map((k) => [k, Z.akte.dokumente.filter((d) => d.kategorie === k)]).filter(([, l]) => l.length);
  return h("div", { class: "ansicht rollen ablage", ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); lade(e.dataTransfer.files); } },
    h("div", { class: "kopfzeile" }, h("h1", {}, "Dokumente"), h("label", {}, "Ablegen als ", kat), h("button", { class: "haupt", onclick: () => wahl.click() }, "Datei wählen"), wahl),
    h("p", { class: "hinweis" }, "Dateien können auch hierher gezogen werden, zum Beispiel Röntgenbilder aus dem Scan-Ordner. Sie werden verschlüsselt gespeichert."),
    gruppen.length ? gruppen.map(([k, l]) => [h("h2", {}, k), h("table", { class: "liste" }, h("tbody", {}, l.map((d) => h("tr", {}, h("td", { class: "datum" }, tag(d.datum)), h("td", {}, h("button", { class: "verweis", onclick: () => auf(d) }, d.name)), h("td", { class: "zahl" }, `${Math.max(1, Math.round(d.groesse / 1024))} KB`), h("td", { class: "zahl" }, h("button", { onclick: () => frage("Dokument löschen?", `„${d.name}“ wird aus der Akte entfernt.`, "Löschen", async () => !!(await schreibe("DELETE", `/ordi/dokumente/${d.id}`, null, "Gelöscht"))) }, "Löschen"))))))]) : h("p", { class: "leer" }, "Noch keine Dokumente."));
}

// ── Termine der Person ───────────────────────────────────────────────────
export function patTermineAnsicht() {
  const STAND = { geplant: "geplant", wartet: "wartet", behandlung: "in Behandlung", fertig: "war da", nicht_erschienen: "nicht erschienen" };
  const raum = Object.fromEntries(Z.start.raeume.map((r) => [r.id, r.name]));
  return h("div", { class: "ansicht rollen" }, h("div", { class: "kopfzeile" }, h("h1", {}, "Termine"), h("button", { class: "haupt", onclick: () => terminFenster({ patient: { id: Z.pid, name: name(Z.akte.patient) } }) }, "Neuer Termin")),
    h("table", { class: "liste" }, h("thead", {}, h("tr", {}, ["Datum", "Zeit", "Raum", "Behandler:in", "Grund", "Stand", ""].map((x) => h("th", {}, x)))), h("tbody", {}, Z.akte.termine.map((t) => h("tr", { class: t.datum < Z.start.heute ? "vorbei" : "" }, h("td", {}, tag(t.datum)), h("td", {}, `${t.von} bis ${t.bis}`), h("td", {}, raum[t.raum_id]), h("td", {}, t.behandler), h("td", {}, t.titel, t.notiz && ` · ${t.notiz}`), h("td", {}, STAND[t.stand]), h("td", { class: "zahl" }, h("button", { onclick: () => terminFenster(t) }, "Öffnen")))),
      !Z.akte.termine.length && h("tr", {}, h("td", { colspan: 7, class: "leer" }, "Noch keine Termine.")))));
}

// ── Paro ─────────────────────────────────────────────────────────────────
export function paroAnsicht() {
  const heute = Z.akte.paro.find((p) => p.datum === Z.start.heute);
  const gezeigt = heute ?? Z.akte.paro[0];
  const stand = structuredClone(gezeigt?.zaehne ?? {});
  const fehlend = new Set();
  for (const k of Z.akte.kartei) { if (!k.zahn) continue; if ((k.art === "status" && k.code === "fehlt")) fehlend.add(k.zahn); if (k.art === "status" && k.code !== "fehlt") fehlend.delete(k.zahn); }
  const z = (zahn) => (stand[zahn] ??= { st: Array(6).fill(null), blut: Array(6).fill(false), lock: 0 });
  const kennzahl = h("b", {});
  const rechne = () => {
    const alle = Object.values(stand).flatMap((x) => x.st.map((t, i) => [t, x.blut[i]])).filter(([t]) => t !== null);
    kennzahl.textContent = alle.length ? `BOP ${Math.round((100 * alle.filter(([, b]) => b).length) / alle.length)} % · ${alle.filter(([t]) => t >= 4).length} Stellen ab 4 mm · ${alle.filter(([t]) => t >= 6).length} ab 6 mm` : "Noch keine Werte";
  };
  const eingabe = (zahn, i) => {
    const w = stand[zahn]?.st[i] ?? null;
    const farbe = (e) => { const v = e.value === "" ? 0 : Number(e.value); e.className = `st ${v >= 6 ? "tief" : v >= 4 ? "mittel" : ""} ${stand[zahn]?.blut[i] ? "blut" : ""}`; };
    const e = h("input", { inputmode: "numeric", maxlength: 2, value: w ?? "", "aria-label": `Zahn ${zahn}, ${["mesiobukkal", "bukkal", "distobukkal", "mesiolingual", "lingual", "distolingual"][i]}`,
      oninput: () => {
        if (/b/i.test(e.value)) { z(zahn).blut[i] = !z(zahn).blut[i]; e.value = z(zahn).st[i] ?? ""; } else {
          const n = e.value === "" ? null : Number(e.value);
          if (n !== null && !(n >= 0 && n <= 15)) { e.value = z(zahn).st[i] ?? ""; return; }
          z(zahn).st[i] = n;
          if (n !== null && (n >= 2 || e.value.length === 2)) { const alle = [...tafel.querySelectorAll("input.st")]; alle[alle.indexOf(e) + 1]?.focus(); }
        }
        farbe(e); rechne();
      }, onfocus: () => e.select() });
    farbe(e);
    return e;
  };
  const reihe = (r) => {
    const rechts = (zahn) => ["1", "4"].includes(zahn[0]);
    const folge = (zahn, ab) => (rechts(zahn) ? [ab + 2, ab + 1, ab] : [ab, ab + 1, ab + 2]);
    const zeile = (text, ab) => h("tr", {}, h("th", {}, text), r.map((zahn) => h("td", {}, fehlend.has(zahn) ? "" : h("div", { class: "drei" }, folge(zahn, ab).map((i) => eingabe(zahn, i))))));
    return h("table", { class: "paro" }, h("tbody", {}, h("tr", {}, h("th"), r.map((x) => h("th", { class: fehlend.has(x) ? "fehlt" : "" }, x))), zeile("außen", 0), zeile("innen", 3),
      h("tr", {}, h("th", {}, "Lock."), r.map((x) => h("td", {}, !fehlend.has(x) && h("select", { "aria-label": `Lockerung ${x}`, onchange: (e) => { z(x).lock = Number(e.target.value); } }, [0, 1, 2, 3].map((n) => h("option", { value: n, selected: (stand[x]?.lock ?? 0) === n }, n || ""))))))));
  };
  const tafel = h("div", { class: "paro-tafel" }, REIHEN.slice(0, 2).map(reihe));
  rechne();
  return h("div", { class: "ansicht rollen" }, h("div", { class: "kopfzeile" }, h("h1", {}, "Paro-Status"), kennzahl, hat("arzt", "assistenz") && h("button", { class: "haupt", onclick: () => schreibe("PUT", `/ordi/patienten/${Z.pid}/paro`, { zaehne: stand }, "Messung von heute gespeichert") }, "Als Messung von heute speichern")),
    h("p", { class: "hinweis" }, gezeigt ? `Angezeigt: Messung vom ${tag(gezeigt.datum)}. ` : "", "Sondierungstiefe in mm eintippen, die Eingabe springt weiter. Taste B schaltet Blutung um."), tafel,
    Z.akte.paro.length > 1 && [h("h2", {}, "Frühere Messungen"), h("p", {}, Z.akte.paro.slice(1).map((p) => tag(p.datum)).join(", "))]);
}

// ── KFO ──────────────────────────────────────────────────────────────────
export function kfoAnsicht() {
  const codes = Z.start.katalog.filter((l) => l.gruppe === "KFO");
  const verlauf = Z.akte.kartei.filter((k) => codes.some((l) => l.code === k.code)).reverse();
  return h("div", { class: "ansicht rollen" }, h("div", { class: "kopfzeile" }, h("h1", {}, "KFO-Verlauf"), h("span", {}, `Alter ${alter(Z.akte.patient.geburtsdatum) ?? "unbekannt"}`)),
    hat("arzt", "assistenz") && h("div", { class: "codeleiste" }, codes.filter((l) => l.aktiv).map((l) => h("button", { class: "code", onclick: () => fenster(l.name, h("div", { class: "felder" }, feld("Bemerkung", "begruendung", "", "textarea", { breit: true, autofocus: true })), [["Eintragen", async (d) => !!(await schreibe("POST", `/ordi/patienten/${Z.pid}/kartei`, { zeilen: [{ code: l.code, ...werte(d) }] }, "Eingetragen"))], ["Abbrechen"]]) }, l.name))),
    h("table", { class: "liste" }, h("thead", {}, h("tr", {}, ["Datum", "Schritt", "Bemerkung", "Honorar", "Ma"].map((x) => h("th", {}, x)))), h("tbody", {}, verlauf.map((k) => h("tr", {}, h("td", {}, tag(k.datum)), h("td", {}, k.text), h("td", {}, k.begruendung), h("td", { class: "zahl" }, euro(k.betrag_cent)), h("td", {}, k.behandler))), !verlauf.length && h("tr", {}, h("td", { colspan: 5, class: "leer" }, "Noch keine KFO-Einträge.")))));
}
export { DEMO };
