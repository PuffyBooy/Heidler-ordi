// Eingabezeile wie in Softdent: „36 mo K2“, „36,37 E“, „16-18 Rö“, „Kon“. Reine Logik, ohne DOM.

const FDI = /^([1-4][1-8]|[5-8][1-5])$/;
const FLAECHEN = /^[modblpivz]{1,6}$/i;
/** Reihenfolge am Zahnbogen, für Bereiche wie 13-23 */
export const REIHEN = [
  ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"],
  ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"],
  ["55", "54", "53", "52", "51", "61", "62", "63", "64", "65"],
  ["85", "84", "83", "82", "81", "71", "72", "73", "74", "75"],
];

export function bereich(von, bis) {
  for (const r of REIHEN) {
    const a = r.indexOf(von), b = r.indexOf(bis);
    if (a >= 0 && b >= 0) return r.slice(Math.min(a, b), Math.max(a, b) + 1);
  }
  return null;
}

/** Zerlegt eine Zeile. Liefert { zaehne: [[zahn, flaechen]], leistung, rest, fehler }. */
export function lies(text, katalog) {
  const wahl = new Map();
  let letzte = [], leistung = null, fehler = null;
  const rest = [];
  const worte = text.replace(/\s*-\s*(?=\d)/g, "-").split(/[\s,;]+/).filter(Boolean);
  for (const w of worte) {
    const b = w.match(/^(\d\d)-(\d\d)$/);
    const zf = w.match(/^(\d\d)([modblpivz]+)$/i);
    if (!leistung && !rest.length && (b || zf || /^\d\d$/.test(w))) {
      const zaehne = b ? bereich(b[1], b[2]) : [zf ? zf[1] : w];
      if (!zaehne || zaehne.some((z) => !FDI.test(z))) { fehler = `Zahn ${w} gibt es nicht`; continue; }
      if (letzte.fertig) letzte = [];
      for (const z of zaehne) { wahl.set(z, zf ? zf[2].toUpperCase() : ""); letzte.push(z); }
      if (zf) letzte.fertig = true;
      continue;
    }
    const genau = !leistung && !rest.length && katalog.find((l) => l.aktiv && l.code === w);
    if (genau) { leistung = genau; continue; }
    if (!leistung && !rest.length && letzte.length && !letzte.fertig && FLAECHEN.test(w)) {
      const f = [...new Set(w.toUpperCase())].join("");
      for (const z of letzte) wahl.set(z, f);
      letzte.fertig = true;
      continue;
    }
    const aehnlich = !leistung && !rest.length && katalog.find((l) => l.aktiv && l.code.toLowerCase() === w.toLowerCase());
    if (aehnlich) { leistung = aehnlich; continue; }
    rest.push(w);
  }
  return { zaehne: [...wahl], leistung, rest: rest.join(" "), fehler };
}

/** Fertige Karteizeilen oder ein Satz, was noch fehlt. */
export function zeilen(leistung, zaehne, { nurPlan = false } = {}) {
  if (leistung.zahn && !zaehne.length) return { fehlt: `${leistung.code}: Bitte zuerst einen Zahn wählen` };
  if (leistung.flaechen && !nurPlan && zaehne.some(([, f]) => !f)) return { fehlt: `${leistung.code}: Bitte die Flächen angeben, z. B. MO` };
  if (!leistung.zahn) return { zeilen: [{ code: leistung.code }] };
  return { zeilen: zaehne.map(([zahn, flaechen]) => ({ code: leistung.code, zahn, flaechen: leistung.flaechen ? flaechen : "" })) };
}
