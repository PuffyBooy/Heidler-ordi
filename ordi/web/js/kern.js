// Gemeinsame Bausteine: DOM, Server-Aufrufe, Zustand, Meldungen, Fenster, Datum und Geld.

import { merke, nummerZeile, sendeFehler } from "./fehler.js";

export const DEMO = document.documentElement.dataset.demo === "1";

/** Zustand der Oberfläche. Patientendaten stehen nur hier im Speicher, nie im Browser-Speicher. */
export const Z = {
  start: null, ich: null, token: null, reiter: "suche", akte: null, pid: null,
  modus: "kartei", planId: null, wahl: new Map(), milch: false, raster: "Priv", historie: null,
  neuZeichnen: () => {}, sperren: () => {},
};

export function h(tag, attr = {}, ...kinder) {
  const svg = ["svg", "g", "path", "rect", "circle", "line", "polygon", "text", "polyline"].includes(tag);
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attr || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "wert") el.value = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kinder.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

// ── Server ───────────────────────────────────────────────────────────────
export class ApiFehler extends Error {
  constructor(status, daten) {
    super(daten?.title || (status ? `Der Server meldet einen Fehler (${status})` : "Der Server ist nicht erreichbar"));
    this.status = status;
    this.code = daten?.code;
    this.nummer = daten ? daten.nummer : status ? "OH-8002" : "OH-8001"; // feste Codes: ordi/fehlercodes.csv
    this.vorfall = daten?.vorfall;
  }
}

/** Pfad beginnt mit /ordi/… (Ordinationssoftware) oder /v1/… (Chairside). */
export async function api(methode, pfad, daten, optionen = {}) {
  if (DEMO) {
    const { demoApi } = await import("./demo.js");
    try { return await demoApi(methode, pfad, daten); } catch (e) {
      if (e.code === "nicht_angemeldet" && Z.token) Z.sperren("Die Anmeldung ist abgelaufen.");
      throw e;
    }
  }
  const kopf = { ...optionen.kopf };
  if (Z.token) kopf.Authorization = `Bearer ${Z.token}`;
  if (optionen.einmal) kopf["Idempotency-Key"] = crypto.randomUUID();
  let body;
  if (daten instanceof FormData) body = daten;
  else if (daten !== undefined && daten !== null) {
    kopf["Content-Type"] = "application/json";
    body = JSON.stringify(daten);
  }
  let r;
  try {
    r = await fetch("/api" + pfad, { method: methode, headers: kopf, body });
  } catch {
    merke("server_nicht_erreichbar");
    throw new ApiFehler(0);
  }
  sendeFehler();
  if (!r.ok) {
    let d = await r.json().catch(() => null);
    if (!d?.nummer) { merke("antwort_unlesbar"); d = null; }
    if (r.status === 401 && Z.token) Z.sperren("Die Anmeldung ist abgelaufen.");
    if (d?.code === "chairside_aus") Z.start.einstellungen.chairside = false;
    throw new ApiFehler(r.status, d);
  }
  if (optionen.roh === "text") return r.text();
  if (optionen.roh === "blob") return r.blob();
  return r.json();
}

/** Führt eine Aktion aus und zeigt Fehler als Meldung. Liefert undefined, wenn es nicht geklappt hat. */
export async function tun(fn, erfolg) {
  try {
    const erg = await fn();
    if (erfolg) melde(erfolg);
    return erg ?? true;
  } catch (e) {
    meldeFehler(e);
    return undefined;
  }
}

/** Zeigt einen Fehler mit Code. Was nicht vom Server kommt, ist ein Programmfehler und wird gesammelt. */
export function meldeFehler(e) {
  if (e instanceof ApiFehler) return melde(e.message, "fehler", e);
  console.error(e);
  merke("oberflaeche_fehler", e);
  melde("Das hat nicht geklappt. Bitte noch einmal versuchen.", "fehler", { nummer: "OH-8003" });
}

export async function akteLaden(pid = Z.pid) {
  const a = await api("GET", `/ordi/patienten/${pid}/akte`);
  if (pid !== Z.pid) {
    Z.wahl.clear();
    Z.modus = "kartei";
    Z.historie = null;
  }
  Z.pid = pid;
  Z.akte = a;
  Z.start.einstellungen.chairside = a.chairside; // wer ihn an einem anderen Platz umlegt, meint alle Plätze
  if (!a.plaene.some((p) => p.id === Z.planId)) Z.planId = a.plaene.find((p) => p.status !== "erledigt")?.id ?? null;
  if (Z.historie) Z.historie = await api("GET", `/ordi/patienten/${pid}/kartei?historie=true`);
  return a;
}

/** Schreiben und danach die Akte frisch anzeigen. */
export async function schreibe(methode, pfad, daten, erfolg, optionen) {
  const erg = await tun(() => api(methode, pfad, daten, optionen));
  const geladen = !(Z.pid && Z.token) || (await tun(() => akteLaden()));
  Z.neuZeichnen();
  // Erst jetzt melden: Wer nach der Meldung weitertippt, verliert sonst beim Neuzeichnen seine Eingabe
  if (erg && geladen && erfolg) melde(erfolg);
  return erg;
}

/** Schalter aus der Verwaltung. Aus = Software ohne Aufnahmen, Freigaben und Vorschläge. */
export const chairsideAn = () => Z.start.einstellungen.chairside;
/** Wer nur Admin ist, verwaltet den Server und sieht keine Patientendaten. */
export const imTeam = () => hat("arzt", "assistenz", "verwaltung");
export const hat = (...rollen) => rollen.some((r) => Z.ich?.rollen.includes(r));

// ── Meldungen und Fenster ────────────────────────────────────────────────
export function melde(text, art = "ok", nr = null) {
  let box = document.getElementById("meldungen");
  if (!box) document.body.append((box = h("div", { id: "meldungen", role: "status", "aria-live": "polite" })));
  // Offene Fenster liegen in der obersten Ebene; die Meldung muss mit hinein, sonst ist sie verdeckt
  ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(box);
  const m = h("div", { class: `meldung ${art}` }, text, nummerZeile(nr));
  box.replaceChildren(m);
  setTimeout(() => m.remove(), nr?.vorfall ? 20000 : art === "fehler" ? 7000 : 3000);
}

/** Fenster mit Knöpfen. `knoepfe`: [Text, async () => true|false (offen lassen), Klasse]. */
export function fenster(titel, inhalt, knoepfe = [["Schließen"]], optionen = {}) {
  const d = h("dialog", { class: optionen.klasse, "aria-label": titel });
  const zu = () => { d.close(); };
  d.addEventListener("close", () => {
    const m = d.querySelector("#meldungen"); // eine gerade gezeigte Meldung überlebt das Schließen
    if (m) ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(m);
    d.remove(); optionen.beimSchliessen?.(); });
  const leiste = h("div", { class: "fenster-fuss" }, knoepfe.map(([text, fn, klasse], i) => {
    const b = h("button", {
      type: i === 0 && fn ? "submit" : "button", class: klasse ?? (i === 0 && fn ? "haupt" : ""),
      onclick: i === 0 && fn ? null : async () => { if (!fn || (await fn(d)) !== false) zu(); },
    }, text);
    return b;
  }));
  const f = h("form", { method: "dialog", onsubmit: async (e) => {
    e.preventDefault();
    const fn = knoepfe[0]?.[1];
    if (!fn) return zu();
    const b = leiste.firstElementChild;
    if (b.disabled) return;
    b.disabled = true;
    try { if ((await fn(d)) !== false) zu(); } finally { b.disabled = false; }
  } },
  h("header", {}, h("h2", {}, titel), h("button", { type: "button", class: "zu", "aria-label": "Schließen", onclick: zu }, "✕")),
  h("div", { class: "fenster-inhalt" }, inhalt), leiste);
  d.append(f);
  document.body.append(d);
  d.showModal();
  d.querySelector("[autofocus]")?.focus();
  return d;
}

export function frage(titel, text, ja, fn, klasse = "gefahr") {
  return fenster(titel, h("p", {}, text), [[ja, fn, klasse], ["Abbrechen"]]);
}

/** Beschriftetes Feld. Typen: text, date, time, number, textarea, select ([[wert, text]]), checkbox. */
export function feld(text, name, wert = "", typ = "text", optionen = {}) {
  const { auswahl, breit, ...rest } = optionen;
  let el;
  if (typ === "textarea") el = h("textarea", { name, rows: 3, ...rest }, wert ?? "");
  else if (typ === "select") {
    el = h("select", { name, ...rest }, auswahl.map(([w, t]) => h("option", { value: w, selected: String(w) === String(wert ?? "") }, t)));
  } else if (typ === "checkbox") {
    return h("label", { class: "haken" }, h("input", { type: "checkbox", name, checked: !!wert, ...rest }), text);
  } else el = h("input", { type: typ, name, value: wert ?? "", autocomplete: "off", ...rest });
  return h("label", { class: "feld" + (breit ? " breit" : "") }, h("span", {}, text), el);
}

export function werte(wurzel) {
  const erg = {};
  for (const el of wurzel.querySelectorAll("[name]")) erg[el.name] = el.type === "checkbox" ? el.checked : el.value;
  return erg;
}

// ── Datum und Geld ───────────────────────────────────────────────────────
export const isoTag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const alsDatum = (iso) => { const [j, m, t] = iso.split("-").map(Number); return new Date(j, m - 1, t); };
export const plusTage = (iso, n) => { const d = alsDatum(iso); d.setDate(d.getDate() + n); return isoTag(d); };
export const tag = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
export const wochentag = (iso, lang = false) => alsDatum(iso).toLocaleDateString("de-AT", { weekday: lang ? "long" : "short" });
export const alter = (iso) => {
  if (!iso) return null;
  const g = alsDatum(iso), n = alsDatum(Z.start.heute);
  return n.getFullYear() - g.getFullYear() - (n.getMonth() < g.getMonth() || (n.getMonth() === g.getMonth() && n.getDate() < g.getDate()) ? 1 : 0);
};
export const euro = (cent) => ((cent || 0) / 100).toLocaleString("de-AT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true });
/** „1.234,50“ → 123450; leer → null; Unsinn → NaN */
export function cent(text) {
  const t = String(text).trim().replace(/[€\s]/g, "");
  if (!t) return null;
  if (!/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(t)) return NaN;
  const n = /^\d{1,3}(\.\d{3})+/.test(t) ? t.replaceAll(".", "").replace(",", ".") : t.replace(",", ".");
  return Math.round(Number(n) * 100);
}
export const name = (p) => (p ? `${p.nachname} ${p.vorname}`.trim() : "");

export function drucke(html) {
  const f = h("iframe", { class: "druck", title: "Druck" });
  f.srcdoc = html;
  f.addEventListener("load", () => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); });
  document.body.append(f);
}

/** Vorschau mit Drucken-Knopf, wie „Heilkostenplan/Honorarnote Vorschau“. */
export async function vorschau(titel, pfad) {
  const html = await tun(() => api("GET", pfad, null, { roh: "text" }));
  if (!html) return;
  const rahmen = h("iframe", { class: "vorschau", title: titel });
  rahmen.srcdoc = html;
  fenster(titel, rahmen, [["Drucken", () => { drucke(html); return false; }], ["Schließen"]], { klasse: "gross" });
}
