// Verwaltung, Finanzverwaltung, Tagesliste und Recall.
import { DEMO, Z, api, cent, chairsideAn, euro, feld, fenster, frage, h, hat, melde, name, tag, tun, vorschau, werte } from "./kern.js";
import { oeffne } from "./kartei.js";
import { umstiegAnsicht } from "./umstieg.js";
import { merke, nummerZeile } from "./fehler.js";
import { fehlerAnsicht } from "./fehlerliste.js";

let bereich = "praxis";
export const zeigeBereich = (k) => { bereich = k; };
const zeitpunkt = (t) => new Date(t).toLocaleString("de-AT", { dateStyle: "short", timeStyle: "short" });
const AKTION = { anmeldung_ok: "Angemeldet", anmeldung_fehler: "Falsche PIN", akte_geoeffnet: "Akte geöffnet", kartei_eingetragen: "In die Kartei eingetragen", kartei_geaendert: "Karteizeile geändert", kartei_geloescht: "Karteizeile gelöscht", stammdaten_geaendert: "Stammdaten geändert", patient_angelegt: "Patient:in angelegt", plan_angelegt: "Heilkostenplan angelegt", plan_geaendert: "Heilkostenplan geändert", rechnung_erstellt: "Honorarnote erstellt", rechnung_storniert: "Honorarnote storniert", zahlung_gebucht: "Zahlung gebucht", termin_angelegt: "Termin angelegt", termin_geaendert: "Termin geändert", termin_stand: "Warteliste geändert", freigabe_ok: "Eintrag freigegeben", einstellungen_geaendert: "Einstellungen geändert", katalog_geaendert: "Leistungskatalog geändert", geraet_gekoppelt: "Arbeitsplatz gekoppelt", geraet_widerrufen: "Arbeitsplatz gesperrt", benutzer_angelegt: "Person angelegt", benutzer_entsperrt: "Person entsperrt", benutzer_deaktiviert: "Zugang gesperrt", benutzer_pin_zurueckgesetzt: "Neue PIN vergeben", raum_angelegt: "Raum angelegt", sms_erinnerung: "SMS-Erinnerung", sms_test: "Test-SMS geschickt", sms_zugang_geaendert: "SMS-Zugang geändert", fehler_erledigt: "Fehler als erledigt markiert", fehler_wieder_offen: "Fehler wieder geöffnet" };
const zeilenKopf = (...t) => h("thead", {}, h("tr", {}, t.map((x) => h("th", {}, x))));
export const startNeu = async () => { Z.start = await api("GET", "/ordi/start"); };
const nochmal = async () => { await tun(startNeu); Z.neuZeichnen(); };

const BEREICHE = {
  praxis: ["Ordination", () => {
    const e = Z.start.einstellungen;
    const f = h("form", { onsubmit: async (ev) => { ev.preventDefault(); const w = werte(f); w.zahlungsziel_tage = Number(w.zahlungsziel_tage); w.kalender_raster_min = Number(w.kalender_raster_min); if (await tun(() => api("PUT", "/ordi/einstellungen", w), "Gespeichert")) nochmal(); } },
      h("fieldset", {}, h("legend", {}, "Kopf der Honorarnote"), h("div", { class: "felder" }, feld("Name", "praxis_name", e.praxis_name), feld("Zusatz, z. B. Fachgebiet", "praxis_zusatz", e.praxis_zusatz), feld("Adresse", "adresse", e.adresse, "textarea"), feld("Telefon", "telefon", e.telefon), feld("E-Mail", "email", e.email), feld("UID", "uid", e.uid), feld("IBAN", "iban", e.iban), feld("Bank", "bank", e.bank), feld("Zahlungsziel in Tagen", "zahlungsziel_tage", e.zahlungsziel_tage, "number", { min: 0, max: 180 }), feld("Fußtext", "rechnung_fusstext", e.rechnung_fusstext, "textarea"))),
      h("fieldset", {}, h("legend", {}, "Kalender"), h("div", { class: "felder" }, feld("Von", "kalender_von", e.kalender_von, "time"), feld("Bis", "kalender_bis", e.kalender_bis, "time"), feld("Raster", "kalender_raster_min", e.kalender_raster_min, "select", { auswahl: [5, 10, 15, 20, 30].map((x) => [x, `${x} Minuten`]) }))),
      hat("admin") ? h("button", { class: "haupt" }, "Speichern") : h("p", { class: "hinweis" }, "Ändern kann das nur die Verwaltung mit Admin-Rechten."));
    return f;
  }],
  katalog: ["Leistungen und Preise", () => {
    const bearbeite = (l = { code: "", name: "", leiste: "raster", gruppe: "Priv", farbe: "", symbol: "", abrechnung: "P", preis_cent: 0, chairside: "", aktiv: 1 }) => fenster(l.code ? `Leistung ${l.code}` : "Neue Leistung", h("div", { class: "felder" },
      feld("Kürzel", "code", l.code, "text", l.code ? { readonly: true } : { required: true, maxlength: 8 }), feld("Bezeichnung", "name", l.name, "text", { required: true }), feld("Preis in €", "preis", euro(l.preis_cent)), feld("Abrechnung", "abrechnung", l.abrechnung, "select", { auswahl: [["P", "Privat"], ["K", "Kasse"]] }),
      feld("Platz", "leiste", l.leiste, "select", { auswahl: [["oben", "Leiste oben"], ["unten", "Leiste unten"], ["raster", "Raster links"], ["keine", "nur Eingabezeile"]] }), feld("Reiter im Raster", "gruppe", l.gruppe), feld("Farbe", "farbe", l.farbe, "select", { auswahl: [["", "grau"], ["gruen", "grün"], ["gelb", "gelb"], ["rot", "rot"], ["blau", "blau"]] }),
      feld("Zeichnung am Zahn", "symbol", l.symbol, "select", { auswahl: [["", "keine"], ["fuellung", "Füllung"], ["komposit", "Komposit"], ["inlay", "Inlay"], ["krone", "Krone"], ["brueckenglied", "Brückenglied"], ["provisorium", "Provisorium"], ["veneer", "Veneer"], ["implantat", "Implantat"], ["wurzel", "Wurzelfüllung"], ["wurzeloffen", "Wurzelbehandlung offen"], ["stift", "Stift"], ["wsr", "Wurzelspitzenresektion"], ["extraktion", "Extraktion"]] }),
      chairsideAn() && feld("Chairside-Position", "chairside", l.chairside), feld("Braucht einen Zahn", "zahn", l.zahn, "checkbox"), feld("Braucht Flächen", "flaechen", l.flaechen, "checkbox"), feld("Aktiv", "aktiv", l.aktiv, "checkbox")), [["Speichern", async (d) => {
      const { code, preis, ...w } = { chairside: l.chairside, ...werte(d) };
      w.preis_cent = cent(preis) ?? 0;
      if (Number.isNaN(w.preis_cent)) { melde("Der Preis ist keine Zahl", "fehler"); return false; }
      if (!l.code && Z.start.katalog.some((x) => x.code === code.trim())) { melde("Dieses Kürzel gibt es schon", "fehler"); return false; }
      if (!(await tun(() => api("PUT", `/ordi/katalog/${encodeURIComponent(code.trim())}`, w), "Gespeichert"))) return false;
      nochmal();
    }], ["Abbrechen"]]);
    const ohne = Z.start.katalog.filter((l) => l.aktiv && l.abrechnung === "P" && !l.preis_cent).length;
    const darf = hat("admin", "arzt", "verwaltung");
    return [h("div", { class: "kopfzeile" }, h("span", {}, ohne ? `${ohne} Privatleistungen haben noch keinen Preis.` : "Alle Privatleistungen haben einen Preis."), darf && h("button", { class: "haupt", onclick: () => bearbeite() }, "Neue Leistung")),
      Z.start.preisquelle && h("p", { class: "hinweis" }, "Preise in dieser Demo: ", h("a", { href: Z.start.preisquelle.url, target: "_blank", rel: "noopener" }, Z.start.preisquelle.text), ". Ohne Preis bleibt, was dort fehlt oder nicht eindeutig zuzuordnen ist, und alles, was die Kasse zahlt."),
      h("table", { class: "liste klickbar" }, zeilenKopf("Kürzel", "Bezeichnung", "Platz", "Abrechnung", "Preis €", chairsideAn() ? "Chairside" : ""), h("tbody", {}, Z.start.katalog.map((l) => h("tr", { class: l.aktiv ? "" : "alt", tabindex: darf ? 0 : null, onclick: () => darf && bearbeite(l), onkeydown: (e) => { if (darf && e.key === "Enter") bearbeite(l); } }, h("td", { class: "kuerzel" }, l.code), h("td", {}, l.name, l.preis_grundlage && h("div", { class: "leise" }, `Richtlinie: ${l.preis_grundlage}`)), h("td", {}, l.leiste === "raster" ? l.gruppe : l.leiste), h("td", {}, l.abrechnung === "K" ? "Kasse" : "Privat"), h("td", { class: "zahl" }, l.preis_cent ? euro(l.preis_cent) : "–"), h("td", {}, chairsideAn() && l.chairside)))))];
  }],
  personen: ["Personen", async () => {
    const l = await api("GET", "/v1/benutzer");
    const ROLLEN = [["arzt", "Ärztin/Arzt"], ["assistenz", "Assistenz"], ["verwaltung", "Verwaltung"], ["admin", "Admin"]];
    const pinFeld = () => feld("PIN (6 Ziffern)", "pin", "", "password", { required: true, inputmode: "numeric", minlength: 6, maxlength: 6, autocomplete: "new-password" });
    return [h("div", { class: "kopfzeile" }, h("span"), h("button", { class: "haupt", onclick: () => fenster("Neue Person", h("div", { class: "felder" }, feld("Name", "anzeigename", "", "text", { required: true, autofocus: true }), feld("Kürzel", "kuerzel", "", "text", { required: true, maxlength: 12 }), pinFeld(), h("div", { class: "feld" }, h("span", {}, "Rollen"), ROLLEN.map(([w, t]) => feld(t, `rolle-${w}`, false, "checkbox")))), [["Anlegen", async (d) => {
      const w = werte(d);
      const r = await tun(() => api("POST", "/v1/benutzer", { anzeigename: w.anzeigename, kuerzel: w.kuerzel.trim().toUpperCase(), pin: w.pin, rollen: ROLLEN.map(([x]) => x).filter((x) => w[`rolle-${x}`]) }), "Angelegt");
      if (!r) return false;
      nochmal();
    }], ["Abbrechen"]]) }, "Neue Person")),
    h("table", { class: "liste" }, zeilenKopf("Kürzel", "Name", "Rollen", "", ""), h("tbody", {}, l.map((b) => h("tr", { class: b.aktiv ? "" : "alt" }, h("td", {}, b.kuerzel), h("td", {}, b.anzeigename), h("td", {}, b.rollen.map((r) => Object.fromEntries(ROLLEN)[r]).join(", ")), h("td", {}, b.gesperrt && h("button", { onclick: async () => { if (await tun(() => api("POST", `/v1/benutzer/${b.id}/entsperren`), "Entsperrt")) Z.neuZeichnen(); } }, "Entsperren")),
      h("td", { class: "zahl" }, b.aktiv && [h("button", { onclick: () => fenster(`PIN für ${b.kuerzel}`, h("div", { class: "felder" }, pinFeld()), [["Speichern", async (d) => !!(await tun(() => api("POST", `/v1/benutzer/${b.id}/pin-zuruecksetzen`, { pin: werte(d).pin }), "PIN geändert"))], ["Abbrechen"]]) }, "Neue PIN"), b.id !== Z.ich.benutzer_id && h("button", { onclick: () => frage("Zugang sperren?", `${b.anzeigename} kann sich danach nicht mehr anmelden. Einträge bleiben erhalten.`, "Sperren", async () => { if (!(await tun(() => api("POST", `/v1/benutzer/${b.id}/deaktivieren`), "Gesperrt"))) return false; nochmal(); }) }, "Sperren")])))))];
  }],
  raeume: ["Räume", () => [h("table", { class: "liste" }, h("tbody", {}, Z.start.raeume.map((r) => h("tr", {}, h("td", {}, r.name))))), h("form", { class: "zeile", onsubmit: async (e) => { e.preventDefault(); if (await tun(() => api("POST", "/v1/raeume", { name: e.target.elements.name.value }), "Angelegt")) nochmal(); } }, h("input", { name: "name", placeholder: "Neuer Raum", "aria-label": "Neuer Raum", required: true, maxlength: 40 }), h("button", { class: "haupt" }, "Anlegen"))]],
  plaetze: ["Arbeitsplätze", async () => {
    const l = await api("GET", "/v1/geraete");
    return [h("div", { class: "kopfzeile" }, h("span", {}, "Jeder Rechner und jedes iPad wird einmal gekoppelt."), h("button", { class: "haupt", onclick: () => fenster("Arbeitsplatz koppeln", h("div", { class: "felder" }, feld("Art", "typ", "mac", "select", { auswahl: [["mac", "Windows-Arbeitsplatz"], ...(chairsideAn() ? [["ipad", "iPad mit Chairside-App"]] : [])] }), feld("Name", "name", "", "text", { required: true, maxlength: 40, placeholder: "z. B. Empfang" }), feld("Raum", "raum_id", "", "select", { auswahl: [["", "kein fester Raum"], ...Z.start.raeume.map((r) => [r.id, r.name])] })), [["Code erzeugen", async (d) => {
      const w = werte(d);
      const r = await tun(() => api("POST", "/v1/geraete/kopplungscode", { ...w, raum_id: w.raum_id || null }));
      if (!r) return false;
      fenster("Kopplungscode", [h("p", { class: "gross-code" }, r.code), h("p", {}, "Am neuen Platz eingeben. Der Code gilt 10 Minuten und nur einmal.")]);
    }], ["Abbrechen"]]) }, "Neuer Arbeitsplatz")),
    h("table", { class: "liste" }, zeilenKopf("Name", "Art", "Zuletzt gesehen", ""), h("tbody", {}, l.map((g) => h("tr", { class: g.widerrufen ? "alt" : "" }, h("td", {}, g.name), h("td", {}, g.typ === "ipad" ? "iPad" : "Arbeitsplatz"), h("td", {}, g.zuletzt_gesehen ? new Date(g.zuletzt_gesehen).toLocaleString("de-AT", { dateStyle: "short", timeStyle: "short" }) : "nie"), h("td", { class: "zahl" }, g.widerrufen ? "gesperrt" : g.id === Z.ich.geraet_id ? "dieser Platz" : h("button", { onclick: () => frage("Arbeitsplatz sperren?", `${g.name} kann danach nicht mehr auf den Server zugreifen, bis er neu gekoppelt wird.`, "Sperren", async () => { if (!(await tun(() => api("POST", `/v1/geraete/${g.id}/widerrufen`), "Gesperrt"))) return false; Z.neuZeichnen(); }) }, "Sperren"))))))];
  }],
  sms: ["SMS-Erinnerung", async () => {
    const e = Z.start.einstellungen, s = await api("GET", "/ordi/sms");
    const setze = async (w, text) => { if (await tun(() => api("PUT", "/ordi/einstellungen", w), text)) nochmal(); };
    const ergebnis = h("p", { role: "status" });
    const teste = async (ev) => {
      ev.preventDefault();
      const r = await tun(() => api("POST", "/ordi/sms/test", werte(ev.target)));
      if (!r) return;
      ergebnis.className = ""; ergebnis.textContent = "Wird gesendet …";
      for (let i = 0; i < 20 && ergebnis.isConnected; i++) {
        await new Promise((f) => { setTimeout(f, 1500); });
        const t = (await tun(() => api("GET", "/ordi/sms")))?.test;
        if (!t || t.id !== r.id) return;
        if (["geplant", "sendet"].includes(t.status)) continue;
        const ok = t.status === "gesendet";
        ergebnis.className = ok ? "" : "warnzeile";
        ergebnis.textContent = ok ? (s.simuliert ? "Nachgestellt, es wurde nichts verschickt." : "Vom SMS-Dienst angenommen. Sie sollte gleich ankommen.") : `${t.meldung}${t.dienst_code ? ` (Antwort des Dienstes: ${t.dienst_code})` : ""}`;
        return;
      }
      ergebnis.textContent = "Noch keine Antwort vom SMS-Dienst.";
    };
    const f = h("form", { onsubmit: (ev) => { ev.preventDefault(); const w = werte(f); setze({ ...w, sms_stunden: Number(w.sms_stunden) }, "Gespeichert"); } },
      h("div", { class: "felder" }, feld("Stunden vor dem Termin", "sms_stunden", e.sms_stunden, "number", { min: 12, max: 168, required: true }), feld("Senden ab", "sms_von", e.sms_von, "time", { required: true }), feld("Senden bis", "sms_bis", e.sms_bis, "time", { required: true }), feld("Absender (leer = wie bei websms eingestellt)", "sms_absender", e.sms_absender, "text", { maxlength: 11 }), feld("Text", "sms_text", e.sms_text, "textarea", { breit: true, required: true, maxlength: 400 })),
      h("p", { class: "klein" }, "{datum}, {uhrzeit}, {ordination} und {telefon} werden ausgefüllt. Bis 160 Zeichen ist es eine SMS, darüber zählt es als zwei. Fällt der Zeitpunkt vor den Beginn der Sendezeit, geht die SMS am Abend davor hinaus."), h("button", { class: "haupt" }, "Speichern"));
    return [s.simuliert && h("p", { class: "hinweis" }, "Hier wird nichts wirklich verschickt, der Versand ist nachgestellt."),
      h("p", {}, "Patient:innen bekommen vor dem Termin eine SMS mit Datum und Uhrzeit, ohne Namen und ohne Behandlung. Nur wer in den Stammdaten eine Mobilnummer und eine Einwilligung hat. Verschickt wird über websms, den Nachfolger von sms.at."),
      h("div", { class: "schalter" }, h("b", { class: e.sms ? "an" : "" }, e.sms ? "Eingeschaltet" : "Ausgeschaltet"), h("button", { class: e.sms ? "" : "haupt", onclick: () => setze({ sms: !e.sms }, e.sms ? "SMS-Erinnerung ist ausgeschaltet" : "SMS-Erinnerung ist eingeschaltet") }, e.sms ? "Ausschalten" : "Einschalten")),
      h("dl", { class: "daten" }, [["Geplant", s.geplant], ["Gesendet, 30 Tage", s.gesendet], ["Nicht gesendet, 30 Tage", s.nicht_gesendet]].map(([a, b]) => [h("dt", {}, a), h("dd", {}, String(b))])),
      h("h2", {}, "Zeitpunkt und Text"), f,
      h("h2", {}, "Zugang zu websms"), h("form", { class: "zeile", onsubmit: async (ev) => { ev.preventDefault(); if (await tun(() => api("PUT", "/ordi/sms/zugang", werte(ev.target)), "Zugang gespeichert")) Z.neuZeichnen(); } }, h("input", { name: "token", type: "password", autocomplete: "off", required: true, minlength: 8, placeholder: s.zugang ? "Neuer API-Token" : "API-Token", "aria-label": "API-Token" }), h("button", {}, s.zugang ? "Ersetzen" : "Speichern")),
      h("p", { class: "klein" }, s.zugang ? "Ein Token ist gespeichert. Er wird nie angezeigt." : "Den Token legt man im Portal von websms unter „API administration“ an. Er wird verschlüsselt am Server gespeichert."),
      h("h2", {}, "Test"), h("form", { class: "zeile", onsubmit: teste }, h("input", { name: "nummer", type: "tel", required: true, placeholder: "Eigene Mobilnummer", "aria-label": "Mobilnummer für den Test" }), h("button", {}, "Test-SMS senden")), ergebnis];
  }],
  import: ["Umstieg von Softdent", umstiegAnsicht],
  fehler: ["Fehler", fehlerAnsicht],
  chairside: ["Chairside", async () => {
    const an = chairsideAn();
    const setze = async (wert) => { const r = await tun(() => api("PUT", "/ordi/einstellungen", { chairside: wert }), wert ? "Chairside ist eingeschaltet" : "Chairside ist ausgeschaltet"); if (!r) return false; nochmal(); };
    const aus = async () => {
      const l = await tun(() => api("GET", "/ordi/chairside/offen"));
      if (!l) return;
      const offen = [[l.entwuerfe, "Entwurf", "Entwürfe"], [l.vorschlaege, "Vorschlag", "Vorschläge"], [l.aufgaben, "Aufgabe", "Aufgaben"]].filter(([n]) => n).map(([n, ein, viele]) => `${n} ${n === 1 ? ein : viele}`);
      fenster("Chairside ausschalten?", [h("p", {}, "Danach startet an keinem Arbeitsplatz und keinem iPad mehr eine Aufnahme. Was schon in der Kartei steht, bleibt."), offen.length > 0 && h("p", { class: "hinweis" }, `Noch offen: ${offen.join(", ")}. Das bleibt bis zum Wiedereinschalten verborgen. Die Löschfristen laufen weiter.`)], [["Ausschalten", () => setze(false), "gefahr"], ["Abbrechen"]]);
    };
    return [h("p", {}, "Chairside nimmt das Gespräch auf und schreibt daraus den Entwurf für die Kartei. Ohne Chairside läuft alles andere gleich weiter: Kartei, Zahnschema, Heilkostenplan, Kalender und Honorarnoten."),
      h("div", { class: "schalter" }, h("b", { class: an ? "an" : "" }, an ? "Eingeschaltet" : "Ausgeschaltet"), h("button", { class: an ? "" : "haupt", onclick: () => (an ? aus() : setze(true)) }, an ? "Ausschalten" : "Einschalten")), h("p", { class: "klein" }, "Gilt für alle Plätze.")];
  }],
  lernen: ["Chairside-Wörter", async () => {
    const l = (await api("GET", "/v1/lernbausteine")).filter((x) => ["aktiv", "vorgeschlagen"].includes(x.status));
    const entscheide = async (x, aktion) => { if (await tun(() => api("POST", `/v1/lernbausteine/${x.id}/entscheiden`, { aktion }), "Gespeichert")) Z.neuZeichnen(); };
    return [h("p", {}, "Fachwörter, Präparate und Namen, die die Spracherkennung kennen soll."), h("form", { class: "zeile", onsubmit: async (e) => { e.preventDefault(); if (await tun(() => api("POST", "/v1/lernbausteine", { typ: "vokabular", wort: e.target.elements.wort.value }), "Hinzugefügt")) Z.neuZeichnen(); } }, h("input", { name: "wort", placeholder: "Neues Wort", "aria-label": "Neues Wort", required: true, minlength: 2, maxlength: 60 }), h("button", { class: "haupt" }, "Hinzufügen")),
      h("table", { class: "liste" }, h("tbody", {}, l.map((x) => h("tr", {}, h("td", {}, x.wort), h("td", {}, x.status === "aktiv" ? "aktiv" : "Vorschlag aus Korrekturen"), h("td", { class: "zahl" }, x.status === "aktiv" ? h("button", { onclick: () => entscheide(x, "entfernen") }, "Entfernen") : [h("button", { class: "haupt", onclick: () => entscheide(x, "uebernehmen") }, "Übernehmen"), h("button", { onclick: () => entscheide(x, "ablehnen") }, "Ablehnen")]))), !l.length && h("tr", {}, h("td", { class: "leer" }, "Noch keine eigenen Wörter."))))];
  }],
  system: ["Server", async () => {
    const [s, o, protokoll, benutzer] = await Promise.all([api("GET", "/v1/system/status"), api("GET", "/ordi/server"), api("GET", "/v1/audit?limit=12"), api("GET", "/v1/benutzer")]);
    const kuerzel = Object.fromEntries(benutzer.map((b) => [b.id, b.kuerzel])), si = o.sicherung;
    return [DEMO && h("p", { class: "hinweis" }, "Diese Angaben sind in der Demo nachgestellt. ", h("button", { onclick: () => Z.rundgang() }, "Einrichtung ansehen")),
      h("h2", {}, "Zustand"), h("dl", { class: "daten" }, [["Adresse", `https://${o.rechner}:${o.port}`], ["Läuft seit", zeitpunkt(o.gestartet)], ["Version", Z.start.version], ["Datenbank", `${o.datenbank_mb.toLocaleString("de-AT")} MB`], ["Freier Speicher", `${s.platte_frei_prozent} %`], ...(chairsideAn() ? [["Sprachmodell", s.modelle.llm], ["Spracherkennung", s.modelle.asr]] : []), ["Zertifikat gültig bis", tag(s.zertifikat_laeuft_ab) || "–"], ["Hängende Aufträge", s.tote_jobs]].map(([a, b]) => [h("dt", {}, a), h("dd", {}, String(b))])),
      h("h2", {}, "Sicherung"), si ? [!si.aktuell && h("p", { class: "warnzeile" }, si.zuletzt ? "Die letzte Sicherung ist älter als einen Tag. Bitte Laufwerk und Aufgabe „Ordi Sicherung“ prüfen." : "Es gibt noch keine Sicherung an diesem Ort."), h("dl", { class: "daten" }, [["Zuletzt", si.zuletzt ? zeitpunkt(si.zuletzt) : "noch nie"], ["Ort", si.ziel], ["Vorhanden", si.anzahl], ["Nächste", "täglich um 20:30"]].map(([a, b]) => [h("dt", {}, a), h("dd", {}, String(b))]))] : h("p", {}, "Die tägliche Sicherung richtet server-einrichten.cmd unter Windows ein."),
      h("h2", {}, "Protokoll"), h("p", { class: "klein" }, "Wer hat wann was getan. Einträge lassen sich nicht unbemerkt ändern."), h("table", { class: "liste protokoll" }, zeilenKopf("Zeit", "Person", "Was"), h("tbody", {}, protokoll.map((p) => h("tr", {}, h("td", {}, zeitpunkt(p.zeitpunkt)), h("td", {}, kuerzel[p.akteur] ?? "System"), h("td", {}, AKTION[p.aktion] ?? p.aktion.replaceAll("_", " ")))))),
      h("button", { onclick: async () => { const r = await tun(() => api("GET", "/v1/audit/pruefen")); if (r) melde(r.ok ? "Protokoll ist lückenlos und unverändert" : "Das Protokoll ist beschädigt!", r.ok ? "ok" : "fehler"); } }, "Protokoll prüfen")];
  }],
};
const NUR_ADMIN = ["chairside", "personen", "raeume", "plaetze", "sms", "import", "fehler", "system"], NUR_ARZT = ["lernen"];

export function verwaltungAnsicht() {
  const sichtbar = Object.entries(BEREICHE).filter(([k]) => (!NUR_ADMIN.includes(k) || hat("admin")) && (!NUR_ARZT.includes(k) || (hat("arzt") && chairsideAn())));
  if (!sichtbar.some(([k]) => k === bereich)) bereich = "praxis";
  const inhalt = h("div", { class: "verw-inhalt" }, "Lädt …");
  const [titel, baue] = BEREICHE[bereich];
  Promise.resolve().then(baue).then((x) => inhalt.replaceChildren(h("h1", {}, titel), ...[x].flat(Infinity).filter(Boolean)), (e) => { console.error(e); if (!e.nummer) merke("oberflaeche_fehler", e); inhalt.replaceChildren(h("p", { class: "hinweis" }, e.nummer ? e.message : "Das ließ sich nicht anzeigen.", nummerZeile(e.nummer ? e : { nummer: "OH-8003" }))); });
  return h("div", { class: "ansicht verwaltung" }, h("nav", { "aria-label": "Verwaltung" }, sichtbar.map(([k, [t]]) => h("button", { class: k === bereich ? "an" : "", onclick: () => { bereich = k; Z.neuZeichnen(); } }, t, k === "fehler" && Z.start.offene_fehler > 0 && h("small", { class: "zaehler", title: "Offene Fehler" }, Z.start.offene_fehler)))), inhalt);
}

// ── Finanzverwaltung ─────────────────────────────────────────────────────
export function finanzverwaltungAnsicht() {
  const el = h("div", { class: "ansicht rollen" }, "Lädt …");
  tun(async () => {
    const l = await api("GET", "/ordi/offene-posten");
    const summe = l.reduce((s, r) => s + r.offen_cent, 0);
    el.replaceChildren(h("div", { class: "kopfzeile" }, h("h1", {}, "Offene Posten"), h("b", {}, `${euro(summe)} €`)),
      h("table", { class: "liste" }, zeilenKopf("Patient:in", "Nummer", "Fällig", "Offen", "Status", ""), h("tbody", {}, l.map((r) => h("tr", {}, h("td", {}, h("button", { class: "verweis", onclick: () => oeffne(r.patient_id, "finanz") }, name(r.patient))), h("td", {}, r.nr), h("td", {}, tag(r.faellig_am)), h("td", { class: "zahl" }, euro(r.offen_cent)), h("td", {}, h("span", { class: `status ${r.status}` }, r.status), r.mahnstufe ? ` · ${r.mahnstufe}× gemahnt, zuletzt ${tag(r.gemahnt_am)}` : ""), h("td", { class: "zahl" }, r.status === "überfällig" && r.gemahnt_am !== Z.start.heute && h("button", { class: "haupt", onclick: async () => { if (await tun(() => api("POST", `/ordi/rechnungen/${r.id}/mahnen`), "Mahnung erstellt")) { Z.neuZeichnen(); vorschau("Mahnung", `/ordi/rechnungen/${r.id}/druck?mahnung=true`); } } }, "Mahnen"), r.mahnstufe > 0 && h("button", { onclick: () => vorschau("Mahnung", `/ordi/rechnungen/${r.id}/druck?mahnung=true`) }, "Mahnung ansehen")))), !l.length && h("tr", {}, h("td", { colspan: 6, class: "leer" }, "Alles bezahlt.")))));
  });
  return el;
}

// ── Tagesliste ───────────────────────────────────────────────────────────
let zeitraum = null;
export function tageslisteAnsicht() {
  zeitraum ??= [Z.start.heute, Z.start.heute];
  const koerper = h("div", { class: "tabelle" });
  const lade = () => tun(async () => {
    const l = await api("GET", `/ordi/leistungsliste?von=${zeitraum[0]}&bis=${zeitraum[1]}`);
    const gruppen = Map.groupBy ? Map.groupBy(l, (z) => z.patient_id) : l.reduce((m, z) => m.set(z.patient_id, [...(m.get(z.patient_id) ?? []), z]), new Map());
    const summe = (x, a) => x.filter((z) => z.abrechnung === a).reduce((s, z) => s + z.betrag_cent, 0);
    const summen = (x) => [h("td", { class: "zahl" }, euro(summe(x, "K"))), h("td", { class: "zahl" }, euro(summe(x, "P"))), h("td", { class: "zahl" }, euro(summe(x, "K") + summe(x, "P")))];
    koerper.replaceChildren(h("table", { class: "tagesliste" }, zeilenKopf("Datum", "Zahn", "Code", "Behandlung", "Ma", "Kasse", "Privat", "Gesamt"), h("tbody", {}, [...gruppen].map(([pid, z]) => [h("tr", { class: "gruppe" }, h("td", { colspan: 5 }, h("button", { class: "verweis", onclick: () => oeffne(pid) }, `Name: ${name(z[0].patient)}`), `  SVN ${z[0].patient?.svnr || "–"}  PatNr ${z[0].patient?.nr}`), summen(z)),
      z.map((x) => h("tr", {}, h("td", {}, tag(x.datum)), h("td", {}, `${x.zahn} ${x.flaechen}`), h("td", { class: "kuerzel" }, x.code), h("td", { class: "text kurz" }, x.text), h("td", {}, x.behandler), x.art === "leistung" ? summen([x]) : [h("td"), h("td"), h("td")]))]), !l.length && h("tr", {}, h("td", { colspan: 8, class: "leer" }, "In diesem Zeitraum gibt es keine Einträge."))), h("tfoot", {}, h("tr", {}, h("td", { colspan: 5 }, `${gruppen.size} Patient:innen`), summen(l)))));
  });
  lade();
  return h("div", { class: "ansicht" }, h("div", { class: "kopfzeile" }, h("h1", {}, "Tagesliste"), ["von", "bis"].map((t, i) => h("label", {}, `${t} `, h("input", { type: "date", value: zeitraum[i], onchange: (e) => { if (e.target.value) { zeitraum[i] = e.target.value; lade(); } } }))), h("button", { onclick: () => window.print() }, "Drucken")), koerper);
}

export async function recallFenster() {
  const l = await tun(() => api("GET", "/ordi/recall"));
  if (!l) return;
  const d = fenster("Recall fällig", h("table", { class: "liste" }, h("tbody", {}, l.map((p) => h("tr", {}, h("td", {}, h("button", { type: "button", class: "verweis", onclick: () => { d.close(); oeffne(p.id, "pattermine"); } }, name(p))), h("td", {}, `seit ${tag(p.recall_am)}`), h("td", {}, p.telefon))), !l.length && h("tr", {}, h("td", { class: "leer" }, "Niemand ist fällig.")))), [["Schließen"]], { klasse: "mittel" });
}
export { DEMO };
