// Termin und Warteliste (F9): Wochenraster je Raum, Monatsblatt links, Terminfinder, Verschieben per Ziehen.
import { Z, akteLaden, alsDatum, api, chairsideAn, feld, fenster, frage, h, hat, isoTag, melde, meldeFehler, name, plusTage, schreibe, tag, tun, werte, wochentag } from "./kern.js";
import { oeffne } from "./kartei.js";
import { aufnahmeAusTermin, pruefe } from "./chairside.js";

const K = { ab: null, tage: 5, raeume: null, monat: null, termine: [], vormerk: null, suche: null };
const STAND = [["geplant", "Geplant"], ["wartet", "Wartet"], ["behandlung", "In Behandlung"], ["fertig", "Fertig"], ["nicht_erschienen", "Nicht erschienen"]];
const zeitpunkt = (t) => new Date(t).toLocaleString("de-AT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const SMS = { geplant: "geplant für", sendet: "wird gerade gesendet", gesendet: "gesendet", fehler: "vom SMS-Dienst abgelehnt. Bitte anrufen", unklar: "unklar, ob sie angekommen ist. Bei Bedarf anrufen", verpasst: "nicht rechtzeitig gesendet. Bei Bedarf anrufen", ohne_einwilligung: "keine, in den Stammdaten fehlt die Einwilligung", ohne_nummer: "keine, in den Stammdaten fehlt eine gültige Mobilnummer", weiterer: "keine eigene, es gilt die für den ersten Termin des Tages", zu_kurz: "keine, der Termin ist zu kurzfristig" };
const smsText = (s) => `SMS-Erinnerung: ${SMS[s.status]}${s.zeit ? ` ${zeitpunkt(s.zeit)}` : ""}`;
const smsProblem = (t) => ["fehler", "unklar", "verpasst"].includes(t.sms?.status) && t.stand === "geplant";
const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const zeit = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const montag = (iso) => plusTage(iso, -((alsDatum(iso).getDay() + 6) % 7));

function tageListe() {
  if (K.tage === 1) return [K.ab];
  // Arbeitswoche; am Wochenende so weit, dass der gewählte Tag sichtbar bleibt
  if (K.tage === 5 || K.tage === 7) return Array.from({ length: Math.max(K.tage, ((alsDatum(K.ab).getDay() + 6) % 7) + 1) }, (_, i) => plusTage(montag(K.ab), i));
  return Array.from({ length: K.tage }, (_, i) => plusTage(K.ab, i));
}

export async function ladeKalender() {
  K.ab ??= Z.start.heute;
  const t = tageListe();
  const l = await tun(() => api("GET", `/ordi/termine?von=${t[0]}&bis=${t.at(-1)}`));
  if (l) K.termine = l;
}

const neu = async () => { await ladeKalender(); if (Z.reiter === "termine") Z.neuZeichnen(); };

async function speichere(w, tid) {
  try {
    await api(tid ? "PUT" : "POST", tid ? `/ordi/termine/${tid}` : "/ordi/termine", w);
  } catch (e) {
    if (e.code !== "ueberschneidung") { meldeFehler(e); return false; }
    return new Promise((fertig) => {
      let ok = false;
      fenster("Überschneidung", h("p", {}, `${e.message}. Trotzdem eintragen?`), [["Trotzdem eintragen", async () => { ok = await speichere({ ...w, trotzdem: true }, tid); }], ["Abbrechen"]], { beimSchliessen: () => fertig(ok) });
    });
  }
  melde("Termin gespeichert");
  if (Z.pid) await tun(() => akteLaden());
  await ladeKalender();
  Z.neuZeichnen();
  return true;
}

/** Neuer oder bestehender Termin. */
export function terminFenster(t = {}) {
  const arten = Z.start.terminarten;
  let patient = t.patient ?? null;
  const art = arten.find((a) => a.id === t.art_id) ?? arten[1];
  const treffer = h("ul", { class: "treffer" });
  const pfeld = h("input", { value: patient?.name ?? "", placeholder: "Name oder Nummer, leer = Sperre oder Pause", autocomplete: "off", autofocus: !patient, "aria-label": "Patient:in", oninput: async () => {
    patient = null;
    const wort = pfeld.value;
    const l = wort.trim().length > 1 ? (await tun(() => api("GET", `/ordi/patienten?suche=${encodeURIComponent(wort)}`))) || [] : [];
    if (wort !== pfeld.value || patient) return;
    treffer.replaceChildren(...l.slice(0, 6).map((p) => h("li", {}, h("button", { type: "button", onclick: () => { patient = { id: p.id, name: name(p) }; pfeld.value = patient.name; treffer.replaceChildren(); } }, `${name(p)} · ${tag(p.geburtsdatum)}`))));
  } });
  const von = t.von ?? Z.start.einstellungen.kalender_von;
  const formular = h("div", {}, h("label", { class: "feld breit" }, h("span", {}, "Patient:in"), pfeld), treffer, h("div", { class: "felder" },
    feld("Grund", "art_id", art.id, "select", { auswahl: arten.map((a) => [a.id, a.name]), onchange: (e) => {
      const a = arten.find((x) => x.id === e.target.value), f = formular.querySelector.bind(formular);
      if (!t.id) f("[name=bis]").value = zeit(Math.min(min(f("[name=von]").value) + a.dauer_min, 1439));
    } }),
    feld("Datum", "datum", t.datum ?? Z.start.heute, "date"), feld("Von", "von", von, "time", { onchange: (e) => {
      const b = formular.querySelector("[name=bis]");
      if (e.target.value) b.value = zeit(Math.min(min(e.target.value) + dauer, 1439));
    } }), feld("Bis", "bis", t.bis ?? zeit(min(von) + art.dauer_min), "time"),
    feld("Raum", "raum_id", t.raum_id, "select", { auswahl: Z.start.raeume.map((r) => [r.id, r.name]) }),
    feld("Behandler:in", "behandler_id", t.behandler_id ?? Z.start.personen.find((p) => p.arzt)?.id, "select", { auswahl: [["", "offen"], ...Z.start.personen.filter((p) => p.arzt).map((p) => [p.id, p.name])] }),
    feld("Notiz", "notiz", t.notiz, "textarea", { breit: true, rows: 2 })));
  const dauer = t.bis ? min(t.bis) - min(von) : art.dauer_min;
  const knoepfe = [["Speichern", (d) => {
    const w = werte(d);
    if (pfeld.value.trim() && !patient) { melde("Bitte die Person aus der Liste auswählen", "fehler"); return false; }
    const a = arten.find((x) => x.id === w.art_id);
    const titel = t.titel && !arten.some((x) => x.name === t.titel) ? t.titel : a.name;
    return speichere({ ...w, titel, patient_id: patient?.id ?? null, behandler_id: w.behandler_id || null }, t.id);
  }]];
  if (t.id) {
    const offen = t.behandlung && !["abgebrochen", "abgeschlossen", "uebertragen"].includes(t.behandlung.status);
    if (t.patient && chairsideAn() && offen) knoepfe.push(["Entwurf öffnen", () => { pruefe(t.patient.id, t.behandlung.id); }]);
    else if (t.patient && chairsideAn() && t.datum === Z.start.heute && !["fertig", "nicht_erschienen"].includes(t.stand) && hat("arzt", "assistenz")) knoepfe.push(["Aufnahme starten", () => { aufnahmeAusTermin(t); }, "aufnahme"]);
    if (t.patient) knoepfe.push(["Akte öffnen", () => { oeffne(t.patient.id); }]);
    knoepfe.push(["Absagen", () => { frage("Termin absagen?", `${tag(t.datum)}, ${t.von}: ${t.patient?.name ?? t.titel}`, "Absagen", async () => { if (await tun(() => api("POST", `/v1/termine/${t.id}/stornieren`), "Termin abgesagt")) { if (Z.pid) await tun(() => akteLaden()); await ladeKalender(); Z.neuZeichnen(); } }); }, "gefahr"]);
  }
  knoepfe.push(["Abbrechen"]);
  fenster(t.id ? "Termin" : "Neuer Termin", [t.id && h("div", { class: "staende" }, STAND.map(([w, x]) => h("button", { type: "button", class: w === t.stand ? "an" : "", onclick: async (e) => { if (await stand(t.id, w)) e.target.closest("dialog").close(); } }, x))), formular, t.sms && h("p", { class: smsProblem(t) ? "warnzeile" : "klein" }, smsText(t.sms))], knoepfe);
}

async function stand(tid, w) {
  const ok = await tun(() => api("POST", `/ordi/termine/${tid}/stand`, { stand: w }));
  await neu();
  return ok;
}

// ── Links ────────────────────────────────────────────────────────────────
function monatsblatt() {
  const m = alsDatum((K.monat ??= K.ab.slice(0, 8) + "01"));
  const erster = montag(isoTag(m));
  const gezeigt = tageListe();
  const schieb = (n) => { K.monat = isoTag(new Date(m.getFullYear(), m.getMonth() + n, 1)); Z.neuZeichnen(); };
  return h("div", { class: "monat" }, h("div", { class: "monat-kopf" }, h("button", { "aria-label": "Voriger Monat", onclick: () => schieb(-1) }, "‹"), h("b", {}, m.toLocaleDateString("de-AT", { month: "long", year: "numeric" })), h("button", { "aria-label": "Nächster Monat", onclick: () => schieb(1) }, "›")),
    h("div", { class: "monat-tage" }, ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((x) => h("span", {}, x)), Array.from({ length: 42 }, (_, i) => plusTage(erster, i)).map((d) => h("button", { class: [d === Z.start.heute && "heute", gezeigt.includes(d) && "an", d.slice(0, 7) !== K.monat.slice(0, 7) && "fremd"].filter(Boolean).join(" "), "aria-label": tag(d), onclick: () => springe(d) }, Number(d.slice(8)))))); 
}

async function springe(d) { K.ab = d; K.monat = d.slice(0, 8) + "01"; await neu(); }

export function kalenderLinks() {
  K.raeume ??= new Set(Z.start.raeume.map((r) => r.id));
  const schritt = K.tage === 1 ? 1 : K.tage === 5 ? 7 : K.tage;
  return [
    h("div", { class: "kal-raeume" }, Z.start.raeume.map((r) => h("label", { class: "haken" }, h("input", { type: "checkbox", checked: K.raeume.has(r.id), onchange: (e) => { if (e.target.checked) K.raeume.add(r.id); else K.raeume.delete(r.id); Z.neuZeichnen(); } }), r.name))),
    h("div", { class: "kal-tage", role: "radiogroup", "aria-label": "Tage" }, [1, 2, 3, 5, 7].map((n) => h("label", {}, h("input", { type: "radio", name: "tage", checked: K.tage === n, onchange: () => { K.tage = n; neu(); } }), n))),
    monatsblatt(),
    h("div", { class: "knopfpaar drei" }, h("button", { "aria-label": "Zurück blättern", onclick: () => springe(plusTage(K.ab, -schritt)) }, "<<"), h("button", { onclick: () => springe(Z.start.heute) }, "Heute"), h("button", { "aria-label": "Weiter blättern", onclick: () => springe(plusTage(K.ab, schritt)) }, ">>")),
    h("button", { class: "breit", onclick: neu }, "Aktualisieren"),
    h("button", { class: "breit dunkel", onclick: terminsuche }, "Terminsuche"),
    h("button", { class: "breit dunkel", onclick: () => terminFenster({ datum: K.ab, patient: Z.akte ? { id: Z.pid, name: name(Z.akte.patient) } : null }) }, "Neuer Termin"),
    h("div", { class: "legende" }, Z.start.terminarten.map((a) => h("span", {}, h("i", { style: { background: a.farbe } }), a.name))),
  ];
}

function terminsuche() {
  const erg = h("div", { class: "freie" });
  const arten = Z.start.terminarten;
  fenster("Terminsuche", [h("div", { class: "felder" }, feld("Grund", "art", "behandlung", "select", { auswahl: arten.map((a) => [a.id, `${a.name} (${a.dauer_min} min)`]), onchange: (e) => { e.target.closest("dialog").querySelector("[name=dauer]").value = arten.find((a) => a.id === e.target.value).dauer_min; } }), feld("Dauer in Minuten", "dauer", 30, "number", { min: 5, max: 600, step: 5 }), feld("Ab", "ab", K.ab > Z.start.heute ? K.ab : Z.start.heute, "date", { min: Z.start.heute }), feld("Raum", "raum_id", "", "select", { auswahl: [["", "alle"], ...Z.start.raeume.map((r) => [r.id, r.name])] }), feld("Behandler:in", "behandler_id", Z.start.personen.find((p) => p.arzt)?.id ?? "", "select", { auswahl: [["", "egal"], ...Z.start.personen.filter((p) => p.arzt).map((p) => [p.id, p.name])] }),
    h("div", { class: "feld wochentage" }, h("span", {}, "Tage"), ["Mo", "Di", "Mi", "Do", "Fr", "Sa"].map((x, i) => h("label", {}, h("input", { type: "checkbox", value: i, checked: i < 5 }), x)))), erg],
  [["Suchen", async (d) => {
    const w = werte(d);
    const tage = [...d.querySelectorAll(".wochentage input:checked")].map((x) => x.value).join("");
    if (!tage) { melde("Bitte mindestens einen Wochentag wählen", "fehler"); return false; }
    const l = await tun(() => api("GET", `/ordi/freie-termine?${new URLSearchParams({ dauer: w.dauer, ab: w.ab, raum_id: w.raum_id, behandler_id: w.behandler_id, tage })}`));
    if (l) erg.replaceChildren(...(l.length ? l.map((f) => h("button", { type: "button", onclick: () => { d.close(); terminFenster({ ...f, art_id: w.art, behandler_id: w.behandler_id || undefined, patient: Z.akte ? { id: Z.pid, name: name(Z.akte.patient) } : null }); } }, h("b", {}, `${wochentag(f.datum)} ${tag(f.datum)}`), ` ${f.von} · ${Z.start.raeume.find((r) => r.id === f.raum_id).name}`)) : [h("p", { class: "leer" }, "In den nächsten 120 Tagen ist nichts frei.")]));
    return false;
  }], ["Schließen"]]);
}

// ── Raster ───────────────────────────────────────────────────────────────
export function kalenderAnsicht() {
  const e = Z.start.einstellungen;
  const [von, bis, raster] = [min(e.kalender_von), min(e.kalender_bis), e.kalender_raster_min];
  const hoch = 22 / raster; // Pixel je Minute: eine Rasterzeile ist 22 px hoch
  K.raeume ??= new Set(Z.start.raeume.map((r) => r.id));
  const raeume = Z.start.raeume.filter((r) => K.raeume.has(r.id));
  const tage = tageListe();
  const farbe = Object.fromEntries(Z.start.terminarten.map((a) => [a.id, a.farbe]));
  const minute = (ev, sp) => von + Math.max(0, Math.floor((ev.clientY - sp.getBoundingClientRect().top - (K.griff ?? 0)) / hoch / raster)) * raster;
  const block = (t) => {
    const b = Math.max(min(t.von), von), u = Math.min(min(t.bis), bis);
    if (u <= von || b >= bis) return null;
    return h("button", { class: `termin ${t.stand}${t.patient ? "" : " sperre"}`, draggable: "true", style: { top: `${(b - von) * hoch}px`, height: `${Math.max((u - b) * hoch - 1, 15)}px`, background: farbe[t.art_id] ?? "#cdd9e5" }, title: `${t.von} bis ${t.bis} ${t.patient?.name ?? ""} ${t.titel}${t.notiz ? `\n${t.notiz}` : ""}`,
      onclick: (ev) => { ev.stopPropagation(); terminFenster(t); },
      ondragstart: (ev) => { K.zieh = t; K.griff = ev.clientY - ev.currentTarget.getBoundingClientRect().top; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", ""); }, ondragend: () => { K.zieh = null; K.griff = 0; } },
    h("b", {}, t.von), " ", t.patient?.name ?? t.titel, t.patient?.warnhinweis && h("span", { class: "marke rot", title: "Medizinische Hinweise vorhanden" }, "!"), smsProblem(t) && h("span", { class: "marke rot", title: smsText(t.sms) }, "SMS"), h("small", {}, t.patient ? `${t.titel}${t.behandler ? ` · ${t.behandler}` : ""}` : t.notiz));
  };
  // Überschneidungen nebeneinander zeigen
  const legeAus = (liste) => {
    const el = liste.map((t) => [t, block(t)]).filter(([, x]) => x);
    let gruppe = [], ende = 0;
    const fertig = () => {
      const spalten = [];
      for (const [t, x] of gruppe) { let i = spalten.findIndex((s) => s <= min(t.von)); if (i < 0) i = spalten.push(0) - 1; spalten[i] = min(t.bis); x.dataset.i = i; }
      for (const [, x] of gruppe) { x.style.left = `${(100 * x.dataset.i) / spalten.length}%`; x.style.width = `calc(${100 / spalten.length}% - 2px)`; }
      gruppe = [];
    };
    for (const g of el) { if (min(g[0].von) >= ende) fertig(); gruppe.push(g); ende = Math.max(ende, min(g[0].bis)); }
    fertig();
    return el.map(([, x]) => x);
  };
  const spalte = (d, r) => {
    const sp = h("div", { class: "spalte" + (d === Z.start.heute ? " heute" : ""), "data-datum": d, "data-raum": r.id, style: { height: `${(bis - von) * hoch}px` },
      onclick: (ev) => { const m = minute(ev, sp); terminFenster({ datum: d, von: zeit(m), raum_id: r.id, patient: Z.akte ? { id: Z.pid, name: name(Z.akte.patient) } : null }); },
      ondragover: (ev) => ev.preventDefault(),
      ondrop: (ev) => {
        ev.preventDefault();
        const t = K.zieh;
        if (!t) return;
        const m = minute(ev, sp);
        speichere({ datum: d, von: zeit(m), bis: zeit(Math.min(m + min(t.bis) - min(t.von), 1439)), raum_id: r.id, patient_id: t.patient?.id ?? null, behandler_id: t.behandler_id, art_id: t.art_id, titel: t.titel, notiz: t.notiz }, t.id);
      } }, legeAus(K.termine.filter((t) => t.datum === d && t.raum_id === r.id)));
    if (d === Z.start.heute) { const j = new Date(), m = j.getHours() * 60 + j.getMinutes(); if (m > von && m < bis) sp.append(h("i", { class: "jetzt", style: { top: `${(m - von) * hoch}px` } })); }
    return sp;
  };
  const stunden = [];
  for (let m = von; m < bis; m += raster) stunden.push(h("span", { class: m % 60 ? "" : "voll", style: { top: `${(m - von) * hoch}px` } }, m % 60 ? `:${m % 60}` : zeit(m)));
  const wartend = K.termine.filter((t) => t.datum === Z.start.heute && ["wartet", "behandlung"].includes(t.stand));
  const seit = (t) => (t.angekommen_am ? `${Math.max(0, Math.round((Date.now() - new Date(t.angekommen_am)) / 60000))} min` : "");
  return h("div", { class: "ansicht kalender" },
    h("div", { class: "warteliste", role: "region", "aria-label": "Warteliste" }, h("b", {}, "Warteliste"), wartend.length ? wartend.map((t) => h("div", { class: `warte ${t.stand}` }, h("button", { class: "verweis", onclick: () => oeffne(t.patient.id) }, t.patient?.name ?? t.titel), h("small", {}, t.stand === "wartet" ? `wartet ${seit(t)}` : `in Behandlung, ${Z.start.raeume.find((r) => r.id === t.raum_id)?.name}`), t.stand === "wartet" ? h("button", { onclick: () => stand(t.id, "behandlung") }, "Aufrufen") : h("button", { onclick: () => stand(t.id, "fertig") }, "Fertig"))) : h("small", {}, "Niemand wartet. Im Termin auf „Wartet“ klicken, sobald jemand da ist.")),
    !Z.start.raeume.length ? h("p", { class: "leer" }, "Es gibt noch keinen Raum. Unter Verwaltung › Räume anlegen.") :
    h("div", { class: "kal-rahmen" }, h("div", { class: "kal-kopf" }, h("div", { class: "uhr" }), tage.map((d) => h("div", { class: "tag" + (d === Z.start.heute ? " heute" : ""), style: { flex: raeume.length || 1 } }, h("b", {}, `${wochentag(d)} ${tag(d).slice(0, 6)}`), h("div", {}, raeume.map((r) => h("span", {}, r.name)))))),
      h("div", { class: "kal-raster", style: { "--zeile": "22px" } }, h("div", { class: "uhr" }, stunden), tage.map((d) => raeume.map((r) => spalte(d, r))))));
}
