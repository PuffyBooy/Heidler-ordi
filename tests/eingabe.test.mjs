import assert from "node:assert/strict";
import { test } from "node:test";
import { lies, zeilen } from "../ordi/web/js/eingabe.js";

const K = [["K2", 1, 1], ["E", 1, 0], ["Kon", 0, 0], ["Bl", 0, 0], ["Rö", 1, 0]].map(([code, zahn, flaechen]) => ({ code, zahn, flaechen, aktiv: 1 }));
const f = (t) => { const e = lies(t, K); return [e.zaehne, e.leistung?.code, e.rest, e.fehler]; };

test("Eingabezeile", () => {
  assert.deepEqual(f("36 mo K2"), [[["36", "MO"]], "K2", "", null]);
  assert.deepEqual(f("36mo k2"), [[["36", "MO"]], "K2", "", null]);
  assert.deepEqual(f("36, 37 E"), [[["36", ""], ["37", ""]], "E", "", null]);
  assert.deepEqual(f("36 mo 37 od K2"), [[["36", "MO"], ["37", "OD"]], "K2", "", null]);
  assert.deepEqual(f("12-22 Rö")[0].map((z) => z[0]), ["12", "11", "21", "22"]);
  assert.deepEqual(f("36 bl K2"), [[["36", "BL"]], "K2", "", null]);
  assert.deepEqual(f("Bl"), [[], "Bl", "", null]);
  assert.deepEqual(f("Kon alles in Ordnung 36"), [[], "Kon", "alles in Ordnung 36", null]);
  assert.match(f("39 E")[3], /39/);
  assert.match(f("18-48 E")[3], /18-48/);
});

test("Was fehlt", () => {
  assert.match(zeilen(K[0], []).fehlt, /Zahn/);
  assert.match(zeilen(K[0], [["36", ""]]).fehlt, /Flächen/);
  assert.deepEqual(zeilen(K[1], [["36", "MO"]]).zeilen, [{ code: "E", zahn: "36", flaechen: "" }]);
  assert.deepEqual(zeilen(K[2], [["36", ""]]).zeilen, [{ code: "Kon" }]);
});
