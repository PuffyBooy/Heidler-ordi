// Zahnschema: Befund je Zahn aus der Kartei berechnen und als SVG zeichnen.
import { h } from "./kern.js";
import { REIHEN } from "./eingabe.js";

const FARBE = { karies: "#d3342b", fuellung: "#5d7689", komposit: "#3d9fd3", inlay: "#d8a01d" };
const PLAN = { planrot: "#d3342b", plangelb: "#b98a00", plan: "#1d62c9" };
const LAGE = { M: "m", D: "d", O: "o", I: "o", B: "b", V: "b", L: "l", P: "l", Z: "z" };

const leer = () => ({ flaechen: {}, marken: new Set(), plan: [] });

function setze(z, symbol, flaechen) {
  const fl = [...flaechen].map((f) => LAGE[f]).filter(Boolean);
  if (symbol === "gesund") return leer();
  if (symbol === "fehlt" || symbol === "extraktion") return { ...leer(), fehlt: true, plan: z.plan };
  if (FARBE[symbol]) for (const f of fl.length ? fl : ["o"]) z.flaechen[f] = symbol;
  else if (["krone", "brueckenglied", "provisorium", "veneer"].includes(symbol)) { z.ueber = symbol; if (symbol !== "veneer") z.flaechen = {}; if (symbol === "brueckenglied") z.fehlt = false; }
  else if (symbol === "implantat") { z.fehlt = false; z.implantat = true; z.flaechen = {}; z.ueber ??= "offen"; }
  else if (symbol) z.marken.add(symbol);
  return z;
}

/** zahn → Zustand. `planPositionen` sind die offenen Positionen des gewählten Heilkostenplans. */
export function befund(kartei, katalog, planPositionen = []) {
  const symbole = Object.fromEntries(katalog.map((l) => [l.code, l.symbol]));
  const zaehne = {};
  for (const k of kartei) {
    if (!k.zahn || k.storniert || k.ersetzt) continue;
    const z = (zaehne[k.zahn] ??= leer());
    if (k.art === "status") zaehne[k.zahn] = setze(z, k.code, k.flaechen);
    else if (k.art === "leistung") zaehne[k.zahn] = setze(z, symbole[k.code], k.flaechen);
    else if (PLAN[k.art]) z.plan.push({ art: k.art, symbol: symbole[k.code], flaechen: k.flaechen });
  }
  for (const p of planPositionen) {
    if (p.zahn && !p.erledigt) (zaehne[p.zahn] ??= leer()).plan.push({ art: "plan", symbol: symbole[p.code], flaechen: p.flaechen });
  }
  return zaehne;
}

const KRONE = {
  m: "M3 46Q0 58 5 67Q12 72 20 68Q28 72 35 67Q40 58 37 46Q20 39 3 46Z",
  p: "M8 46Q4 59 10 67Q20 73 30 67Q36 59 32 46Q20 40 8 46Z",
  e: "M10 46Q6 57 12 65L20 72L28 65Q34 57 30 46Q20 40 10 46Z",
  s: "M9 46L7 68Q20 73 33 68L31 46Q20 39 9 46Z",
};
const WURZEL = {
  m3: ["M4 46Q3 22 9 6Q14 12 15 43Z", "M14 43Q16 16 20 9Q24 16 26 43Z", "M25 43Q26 12 31 6Q37 22 36 46Z"],
  m2: ["M4 46Q3 22 11 5Q17 14 18 43Z", "M22 43Q23 14 29 5Q37 22 36 46Z"],
  p2: ["M9 46Q8 22 14 8Q18 18 19 42Z", "M21 42Q22 18 26 8Q32 22 31 46Z"],
  1: ["M10 46Q10 20 20 3Q30 20 30 46Z"],
};
const KANAL = { m3: ["M10 44L10 13", "M20 44L20 15", "M30 44L30 13"], m2: ["M11 44L11 12", "M29 44L29 12"], p2: ["M14 44L14 14", "M26 44L26 14"], 1: ["M20 46L20 9"] };

function form(zahn) {
  const [q, n] = [Number(zahn[0]), Number(zahn[1])];
  const oben = q === 1 || q === 2 || q === 5 || q === 6;
  const milch = q > 4;
  if (n >= 6 || (milch && n >= 4)) return { k: "m", w: oben ? "m3" : "m2", oben };
  if (n >= 4) return { k: "p", w: oben && n === 4 ? "p2" : "1", oben };
  return { k: n === 3 ? "e" : "s", w: "1", oben };
}

/** Zeichnung eines Zahns, 40 × 74, Wurzel oben (Unterkiefer wird gespiegelt). */
function zahnbild(zahn, z) {
  const f = form(zahn);
  const g = h("g", { transform: f.oben ? null : "translate(0 74) scale(1 -1)" });
  const plan = Object.fromEntries(z.plan.map((p) => [p.symbol, PLAN[p.art]]));
  const strich = { stroke: "#5b6670", "stroke-width": 1, "stroke-linejoin": "round" };
  if (z.fehlt && !z.implantat) {
    g.append(...WURZEL[f.w].concat(KRONE[f.k]).map((d) => h("path", { d, fill: "none", stroke: "#c3ccd4", "stroke-width": 0.8, "stroke-dasharray": "2 2" })));
    g.append(h("path", { d: "M6 14L34 66M34 14L6 66", stroke: "#5b6670", "stroke-width": 2 }));
  } else {
    if (z.implantat) {
      g.append(h("path", { d: "M14 45L16 10Q20 5 24 10L26 45Z", fill: "#9fb0bd", ...strich }));
      for (let y = 15; y < 44; y += 6) g.append(h("line", { x1: 13, x2: 27, y1: y + 2, y2: y - 1, stroke: "#4b5964", "stroke-width": 1.6 }));
    } else if (z.ueber !== "brueckenglied") {
      g.append(...WURZEL[f.w].map((d) => h("path", { d, fill: "#f6ecd2", ...strich })));
    }
    const m = z.marken;
    if (!z.implantat && (m.has("wurzel") || m.has("wurzeloffen"))) {
      g.append(...KANAL[f.w].map((d) => h("path", { d, stroke: "#c2322a", "stroke-width": 2.4, fill: "none", "stroke-linecap": "round", "stroke-dasharray": m.has("wurzel") ? null : "4 4" })));
    }
    if (m.has("stift")) g.append(h("path", { d: "M20 50L20 22", stroke: "#4b5964", "stroke-width": 4, "stroke-linecap": "round" }));
    if (m.has("wsr")) g.append(h("path", { d: "M2 12L38 12", stroke: "#c2322a", "stroke-width": 2.4 }));
    if (z.ueber !== "offen") {
      const farbe = { krone: "#e2b73f", brueckenglied: "#e2b73f", provisorium: "#e9c9b4", veneer: "#bfe0f2" }[z.ueber] ?? "#fffdf6";
      g.append(h("path", { d: KRONE[f.k], fill: farbe, ...strich }));
    }
    if (m.has("retiniert")) g.append(h("path", { d: "M1 73L39 73", stroke: "#7a4fb0", "stroke-width": 3 }));
    if (m.has("gelockert")) g.append(h("path", { d: "M2 38Q-1 34 2 30M38 38Q41 34 38 30", stroke: "#7a4fb0", "stroke-width": 1.6, fill: "none" }));
  }
  // Geplantes als farbiger Umriss
  if (plan.extraktion) g.append(h("path", { d: "M6 10L34 68M34 10L6 68", stroke: plan.extraktion, "stroke-width": 3 }));
  if (plan.implantat) g.append(h("path", { d: "M13 45L16 9Q20 4 24 9L27 45Z", fill: "none", stroke: plan.implantat, "stroke-width": 2.4 }));
  const kr = plan.krone ?? plan.brueckenglied ?? plan.provisorium ?? plan.veneer;
  if (kr) g.append(h("path", { d: KRONE[f.k], fill: "none", stroke: kr, "stroke-width": 3 }));
  const wu = plan.wurzel ?? plan.wurzeloffen ?? plan.stift ?? plan.wsr;
  if (wu) g.append(...KANAL[f.w].map((d) => h("path", { d, stroke: wu, "stroke-width": 1.6, fill: "none" })));
  return g;
}

/** Flächenkästchen 32 × 32: außen/innen/mesial/distal/okklusal, Lage aus Sicht der Behandlerin. */
function kaestchen(zahn, z, gewaehlt, klick) {
  const q = Number(zahn[0]);
  const rechts = [1, 4, 5, 8].includes(q), oben = [1, 2, 5, 6].includes(q);
  const vorne = Number(zahn[1]) <= 3;
  const E = { l: "0,0 0,32 9,23 9,9", r: "32,0 32,32 23,23 23,9", o: "0,0 32,0 23,9 9,9", u: "0,32 32,32 23,23 9,23", c: "9,9 23,9 23,23 9,23" };
  const lage = { [vorne ? "I" : "O"]: ["o", E.c], M: ["m", rechts ? E.r : E.l], D: ["d", rechts ? E.l : E.r], B: ["b", oben ? E.o : E.u], [oben ? "P" : "L"]: ["l", oben ? E.u : E.o] };
  const g = h("g", {});
  const fehlt = z.fehlt && !z.implantat;
  for (const [buchstabe, [f, punkte]] of Object.entries(lage)) {
    const an = [...gewaehlt].some((x) => LAGE[x] === f);
    const geplant = z.plan.find((p) => FARBE[p.symbol] && [...p.flaechen].some((x) => LAGE[x] === f));
    const p = h("polygon", {
      points: punkte, class: "flaeche" + (an ? " an" : ""), fill: fehlt ? "#e6eaee" : FARBE[z.flaechen[f]] ?? "#fff",
      stroke: geplant ? PLAN[geplant.art] : "#6b7780", "stroke-width": geplant ? 2.6 : 0.8,
      onclick: (e) => { e.stopPropagation(); klick(zahn, buchstabe); },
    });
    p.append(document.createElementNS("http://www.w3.org/2000/svg", "title"));
    p.firstChild.textContent = `${zahn} ${buchstabe}`;
    g.append(p);
  }
  if (z.flaechen.z) g.append(h("line", { x1: 4, x2: 28, y1: oben ? 2 : 30, y2: oben ? 2 : 30, stroke: FARBE[z.flaechen.z], "stroke-width": 4 }));
  return g;
}

/** Ganzes Schema. klick(zahn, flaeche|null, ereignis) */
export function schema(zaehne, wahl, milch, klick) {
  const reihen = milch ? REIHEN.slice(2) : REIHEN.slice(0, 2);
  const n = reihen[0].length, br = 46, x0 = 8 + ((16 - n) * br) / 2;
  const svg = h("svg", { viewBox: `0 0 ${16 * br + 28} 292`, class: "schema", role: "group", "aria-label": "Zahnschema" });
  const mitte = 8 + 8 * br + 6;
  svg.append(h("line", { x1: 0, x2: 16 * br + 28, y1: 146, y2: 146, class: "achse" }), h("line", { x1: mitte, x2: mitte, y1: 0, y2: 292, class: "achse" }));
  reihen.forEach((reihe, r) => reihe.forEach((zahn, i) => {
    const z = zaehne[zahn] ?? leer();
    const x = x0 + i * br + (i >= n / 2 ? 12 : 0);
    const an = wahl.has(zahn);
    const y = r === 0 ? { nr: 142, bild: 4, box: 90, rand: 1 } : { nr: 158, bild: 214, box: 166, rand: 149 };
    const taste = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); klick(zahn, null, e); } };
    svg.append(h("g", { class: "zahn" + (an ? " an" : ""), "data-zahn": zahn, tabindex: 0, role: "button", "aria-pressed": String(an), "aria-label": `Zahn ${zahn}`, onclick: (e) => klick(zahn, null, e), onkeydown: taste },
      h("rect", { x: x - 1, y: y.rand, width: br - 2, height: 142, rx: 2, class: "rahmen" }),
      h("g", { transform: `translate(${x + 2} ${y.bild})` }, zahnbild(zahn, z)),
      h("g", { transform: `translate(${x + 6} ${y.box})` }, kaestchen(zahn, z, wahl.get(zahn) ?? "", klick)),
      h("text", { x: x + 22, y: y.nr, class: "zahnnr" }, zahn)));
  }));
  return svg;
}
