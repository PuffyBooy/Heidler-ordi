import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.document = { documentElement: { dataset: {} }, getElementById: () => null };
const { KONSOLE } = await import("../ordi/web/js/rundgang.js");

test("Rundgang zeigt genau die Schritte aus dem Einrichtungsskript", () => {
  const skript = readFileSync(new URL("../windows/server-einrichten.ps1", import.meta.url), "utf8");
  const echt = [...skript.matchAll(/^\s*Schritt "(.+)"/gm)].map((m) => m[1]);
  const gezeigt = (k) => KONSOLE[k]("CODE").map(([, t]) => t.match(/^\n== (.+)/)?.[1]).filter(Boolean);
  const ohne = (...weg) => echt.filter((s) => !weg.some((w) => s.startsWith(w)));
  assert.deepEqual(gezeigt("server"), ohne("Daten vor", "Spracherkennung"));
  assert.deepEqual(gezeigt("neu"), ohne("Spracherkennung", "Datenbank"));
  assert.deepEqual(gezeigt("sprache"), ohne("Datenbank"));
  const platz = readFileSync(new URL("../windows/arbeitsplatz-einrichten.ps1", import.meta.url), "utf8");
  for (const [, t] of KONSOLE.arbeitsplatz()) assert.ok(platz.includes(t.split(/ {2,}|: /)[0]), t);
});
