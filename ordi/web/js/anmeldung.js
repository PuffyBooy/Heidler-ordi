// Arbeitsplatz koppeln und mit PIN anmelden. Der Geräteschlüssel liegt nicht auslesbar in IndexedDB.
import { DEMO, Z, api, h, melde, tun } from "./kern.js";
import { nummerZeile } from "./fehler.js";

const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));

function db() {
  return new Promise((ok, fehler) => {
    const r = indexedDB.open("ordi", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("geraet");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fehler(r.error);
  });
}
let demoGeraet = { id: "G1", name: "Empfang" };
async function geraet(neu) {
  if (DEMO) { if (neu !== undefined) demoGeraet = neu; return demoGeraet; }
  const d = await db();
  return new Promise((ok, fehler) => {
    const s = d.transaction("geraet", neu === undefined ? "readonly" : "readwrite").objectStore("geraet");
    const r = neu === undefined ? s.get("ich") : neu === null ? s.delete("ich") : s.put(neu, "ich");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fehler(r.error);
  });
}

/** WebCrypto liefert r||s, der Server erwartet DER. */
export function alsDer(roh) {
  const zahl = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    b = b.slice(i);
    return b[0] & 0x80 ? [2, b.length + 1, 0, ...b] : [2, b.length, ...b];
  };
  const r = new Uint8Array(roh), k = [...zahl(r.slice(0, 32)), ...zahl(r.slice(32))];
  return new Uint8Array([0x30, k.length, ...k]);
}

async function koppeln(code) {
  if (DEMO) { const g = await api("POST", "/v1/geraete/koppeln", { code: code.trim().toUpperCase() }); return geraet({ id: g.geraet_id, name: g.name }); }
  const paar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const g = await api("POST", "/v1/geraete/koppeln", { code: code.trim().toUpperCase(), public_key: b64(await crypto.subtle.exportKey("spki", paar.publicKey)) });
  await geraet({ id: g.geraet_id, name: g.name, schluessel: paar.privateKey });
}

async function anmelden(g, kuerzel, pin) {
  Z.token = null;
  if (DEMO) return api("POST", "/v1/anmelden/pin", { geraet_id: g.id, kuerzel, pin });
  const { challenge } = await api("POST", "/v1/anmelden/challenge", { geraet_id: g.id });
  const roh = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, g.schluessel, new TextEncoder().encode(`chairside-anmelden|${challenge}`));
  return api("POST", "/v1/anmelden/pin", { geraet_id: g.id, kuerzel, pin, challenge, geraete_signatur: b64(alsDer(roh)) });
}

const demoZeile = () => DEMO && h("p", { class: "demo-pins" }, h("b", {}, "Demo mit erfundenen Personen. "), "Alles bleibt in diesem Browser.", h("button", { onclick: () => Z.rundgang() }, "Rundgang durch alle Bereiche"));
const kasten = (...inhalt) => h("main", { class: "anmeldung" }, demoZeile(), h("div", { class: "anmelde-kasten" }, h("img", { src: "symbol.svg", alt: "", width: 48, height: 48 }), h("h1", {}, "Heidler Ordination"), inhalt));

/** Zeigt Kopplung oder Anmeldung und ruft danach `weiter` auf. */
export async function anmeldung(wurzel, weiter, hinweis = "") {
  if (!window.isSecureContext) return wurzel.replaceChildren(kasten(h("p", {}, "Bitte über die sichere Adresse (https) öffnen, die bei der Einrichtung angezeigt wurde.")));
  const g = await geraet().catch(() => null);
  if (!g) return zeigeKopplung(wurzel, weiter);
  let personen;
  try { personen = await api("GET", `/v1/anmelden/kacheln?geraet_id=${encodeURIComponent(g.id)}`); } catch (e) {
    if (e.status === 401 || e.status === 403 || e.status === 404) { await geraet(null); return zeigeKopplung(wurzel, weiter, "Dieser Arbeitsplatz ist am Server nicht mehr bekannt. Bitte neu koppeln."); }
    return wurzel.replaceChildren(kasten(h("p", { class: "hinweis" }, `${e.message}.`, nummerZeile(e)), h("button", { class: "haupt", onclick: () => anmeldung(wurzel, weiter) }, "Erneut versuchen")));
  }
  const pins = DEMO ? await api("GET", "/demo/pins") : [];
  let kuerzel = DEMO ? "DR-A" : localStorage.getItem("zuletzt");
  if (!personen.some((p) => p.kuerzel === kuerzel)) kuerzel = personen[0]?.kuerzel;
  const pin = h("input", { type: "password", inputmode: "numeric", autocomplete: "off", maxlength: 12, "aria-label": "PIN", placeholder: "PIN", required: true });
  const knopf = h("button", { class: "haupt" }, "Anmelden");
  const kacheln = h("div", { class: "kacheln", role: "radiogroup", "aria-label": "Person" }, personen.map((p) => h("label", {}, h("input", { type: "radio", name: "wer", value: p.kuerzel, checked: p.kuerzel === kuerzel, onchange: () => { kuerzel = p.kuerzel; pin.focus(); } }), h("b", {}, p.kuerzel), h("span", {}, p.anzeigename))));
  wurzel.replaceChildren(kasten(hinweis && h("p", { class: "hinweis" }, hinweis), h("form", { onsubmit: async (e) => {
    e.preventDefault();
    knopf.disabled = true;
    const r = await tun(() => anmelden(g, kuerzel, pin.value));
    knopf.disabled = false;
    if (!r) { pin.value = ""; return pin.focus(); }
    Z.token = r.token; Z.ich = r;
    if (!DEMO) localStorage.setItem("zuletzt", kuerzel);
    weiter();
  } }, kacheln, h("div", { class: "zeile" }, pin, knopf)), DEMO && h("p", { class: "test-pins" }, "Test-PINs zum Ausprobieren: ", pins.map(([k, p]) => h("button", { type: "button", onclick: () => { kacheln.querySelector(`[value="${k}"]`)?.click(); pin.value = p; pin.focus(); } }, `${k} ${p}`))), h("small", {}, `Arbeitsplatz: ${g.name}`)));
  pin.focus();
}

/** Demo: so sieht ein neuer Rechner beim ersten Öffnen aus. */
export async function zeigeNeuenPlatz(wurzel, weiter) {
  const { code } = await api("GET", "/demo/kopplungscode");
  await geraet(null);
  zeigeKopplung(wurzel, weiter, "", code);
}

function zeigeKopplung(wurzel, weiter, hinweis = "", demoCode = "") {
  const code = h("input", { placeholder: "Kopplungscode", "aria-label": "Kopplungscode", autocomplete: "off", required: true, class: "code-eingabe" });
  wurzel.replaceChildren(kasten(hinweis && h("p", { class: "hinweis" }, hinweis), h("p", {}, "Dieser Arbeitsplatz ist noch nicht gekoppelt. Den Code gibt es am Server oder unter Verwaltung › Arbeitsplätze."), h("form", { class: "zeile", onsubmit: async (e) => {
    e.preventDefault();
    if (await tun(() => koppeln(code.value))) { melde("Arbeitsplatz gekoppelt"); anmeldung(wurzel, weiter); }
  } }, code, h("button", { class: "haupt" }, "Koppeln")), demoCode && h("p", { class: "test-pins" }, "Code für diese Demo: ", h("button", { type: "button", onclick: () => { code.value = demoCode; code.focus(); } }, demoCode))));
  code.focus();
}
