import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
globalThis.document = { documentElement: { dataset: {} }, getElementById: () => null };
const { stellen, merke, sendeFehler, nummerText } = await import("../ordi/web/js/fehler.js");
const { bericht, passt } = await import("../ordi/web/js/fehlerliste.js");
const { Z, api } = await import("../ordi/web/js/kern.js");

const zeilen = readFileSync(new URL("../ordi/fehlercodes.csv", import.meta.url), "utf8").trim().split("\n").slice(1).map((z) => z.split(";"));
const nummern = Object.fromEntries(zeilen.map(([n, k]) => [k, `OH-${n}`]));

test("aus dem Stapel kommen nur Datei, Zeile und Funktion", () => {
  const stapel = "TypeError: Muster Anna geht nicht\n    at oeffne (https://server:8443/js/kartei.js:12:5)\n    at async tun (https://server:8443/js/kern.js:80:17)\n    at https://server:8443/js/app.js:3:1\n    at fremd (chrome-extension://abc/x.js:1:1)";
  assert.deepEqual(stellen(stapel), ["kartei.js:12 oeffne", "kern.js:80 tun", "app.js:3"]);
});

test("Fehler warten auf Anmeldung und Netz, gleiche werden gezählt, nie mit Meldungstext", async () => {
  const gesendet = [];
  let netz = false;
  globalThis.fetch = async (_, o) => { if (!netz) throw new TypeError("weg"); gesendet.push(o.body); return { ok: true }; };
  Z.token = null;
  const e = new TypeError("Muster Anna");
  e.stack = "TypeError: Muster Anna\n    at x (https://s/js/kern.js:1:1)";
  for (let i = 0; i < 3; i++) merke("oberflaeche_fehler", e);
  Z.token = "t";
  await sendeFehler(); // Netz weg: bleibt gemerkt
  netz = true;
  await sendeFehler();
  assert.equal(gesendet.length, 1);
  assert.deepEqual(JSON.parse(gesendet[0]), { schluessel: "oberflaeche_fehler", typ: "TypeError", bereich: "suche", spur: ["kern.js:1 x"], anzahl: 3 });
  Z.token = null;
});

test("api meldet Server weg und unlesbare Antworten mit festem Code", async () => {
  globalThis.fetch = async () => { throw new TypeError("weg"); };
  await assert.rejects(api("GET", "/x"), { nummer: "OH-8001", status: 0 });
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError(); } });
  await assert.rejects(api("GET", "/x"), { nummer: "OH-8002", status: 502 });
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ title: "T", nummer: "OH-9001", vorfall: "ABC234" }) });
  await assert.rejects(api("GET", "/x"), (e) => nummerText(e) === "OH-9001 · Vorfall ABC234" && e.message === "T");
});

test("jeder Code in der Oberfläche steht im Katalog", () => {
  const ordner = new URL("../ordi/web/js/", import.meta.url);
  for (const datei of readdirSync(ordner)) {
    const t = readFileSync(new URL(datei, ordner), "utf8");
    for (const [, k] of t.matchAll(/(?:nein\(\d+, |merke\(|sammle\()"([a-z_]+)"/g)) assert.ok(nummern[k], `${datei}: ${k}`);
    if (datei !== "fehlerliste.js") for (const [n] of t.matchAll(/OH-\d{4}/g)) assert.ok(Object.values(nummern).includes(n), `${datei}: ${n}`);
  }
});

test("nachschlagen und Bericht", () => {
  const f = { nummer: "OH-9001", titel: "Unerwarteter Fehler am Server", quelle: "server", typ: "KeyError", aufruf: "GET /x", ort: "ordi/a.py b", anzahl: 2, zuerst: "a", zuletzt: "b", version: "1", vorfaelle: [{ vorfall: "ABC234" }], spur: ["ordi/a.py:1 b"] };
  for (const t of ["9001", "oh-9001", "OH90", "abc234", "server", ""]) assert.ok(passt(f, t), t);
  for (const t of ["001", "2104", "xyz"]) assert.ok(!passt(f, t), t);
  assert.match(bericht(f), /^OH-9001 .*\nQuelle: Server, KeyError\nAufruf: GET \/x\n/);
});
