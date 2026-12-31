// Rahmen: Reiter, F-Tasten, linke Spalte, Statuszeile.
import { DEMO, Z, akteLaden, api, chairsideAn, fenster, frage, h, hat, imTeam, melde, tag, tun, wochentag } from "./kern.js";
import { sendeFehler, ueberwache } from "./fehler.js";
import { anmeldung } from "./anmeldung.js";
import { linkeSpalte, patientenkasten, planungAnsicht, zahnschemaAnsicht } from "./kartei.js";
import { dokumenteAnsicht, finanzAnsicht, kfoAnsicht, paroAnsicht, patTermineAnsicht, stammdatenAnsicht, sucheAnsicht } from "./patient.js";
import { kalenderAnsicht, kalenderLinks, ladeKalender } from "./kalender.js";
import { aufgabenFenster, aufnahmeLaeuft, aufnahmeLeiste, chairsideAnsicht, freigabenFenster } from "./chairside.js";
import { finanzverwaltungAnsicht, recallFenster, startNeu, tageslisteAnsicht, verwaltungAnsicht } from "./verwaltung.js";

const wurzel = document.getElementById("app");
// Reihenfolge und F-Tasten wie in Softdent: [Schlüssel, Text, Taste, braucht Patient:in, Ansicht]
const REITER = [
  ["suche", "Suche", "F3", false, sucheAnsicht], ["stammdaten", "Stammdaten", "F7", true, stammdatenAnsicht],
  ["termine", "Termin/Warteliste", "F9", false, kalenderAnsicht], ["status", "Status", "F5", true, null],
  ["planung", "Planung", "F6", true, planungAnsicht], ["zahnschema", "Zahnschema", "F4", true, zahnschemaAnsicht],
  ["paro", "Paro", "F10", true, paroAnsicht], ["kfo", "KFO", "F2", true, kfoAnsicht], ["finanz", "Finanz", "F8", true, finanzAnsicht],
  ["dokumente", "Dokumente", null, true, dokumenteAnsicht], ["pattermine", "Pat.Termine", null, true, patTermineAnsicht], ["chairside", "Chairside", null, true, chairsideAnsicht],
];
const WEITERE = { verwaltung: verwaltungAnsicht, finanzverwaltung: finanzverwaltungAnsicht, tagesliste: tageslisteAnsicht };
const reiter = () => REITER.filter(([k]) => k !== "chairside" || chairsideAn());
let schmutzig = false;

async function wechsle(ziel) {
  const r = REITER.find(([k]) => k === ziel);
  if (!imTeam()) ziel = "verwaltung";
  if (r?.[3] && !Z.pid) ziel = "suche";
  if (schmutzig && Z.reiter === "stammdaten" && ziel !== "stammdaten") {
    return frage("Änderungen verwerfen?", "Die Stammdaten sind noch nicht gespeichert.", "Verwerfen", () => { schmutzig = false; wechsle(ziel); });
  }
  schmutzig = false;
  if (ziel === "status") { Z.reiter = "zahnschema"; Z.modus = "status"; return zeichne(); }
  if (ziel === "zahnschema" && Z.modus === "status") Z.modus = "kartei";
  Z.reiter = ziel;
  if (ziel === "termine") await ladeKalender();
  zeichne();
}

function linksAllgemein() {
  const k = (t, fn, klasse = "") => h("button", { class: `breit dunkel ${klasse}`, onclick: fn }, t);
  return [Z.akte && patientenkasten(),
    k("Verwaltung", () => wechsle("verwaltung")), imTeam() && [k("Finanzverwaltung", () => wechsle("finanzverwaltung")), k("Tagesliste", () => wechsle("tagesliste")), k("Recall-Liste", recallFenster)],
    chairsideAn() && imTeam() && k("Freigaben", freigabenFenster, "gruen"), chairsideAn() && imTeam() && k("Aufgaben", aufgabenFenster, "gruen"), k("Kurzhilfe", hilfe),
    h("span", { class: "fueller" }), k("Abmelden", abmelden, "rot")];
}

function hilfe() {
  fenster("Kurzhilfe", [h("h3", {}, "Tasten"), h("dl", { class: "daten" }, REITER.filter((r) => r[2]).sort((a, b) => Number(a[2].slice(1)) - Number(b[2].slice(1))).map((r) => [h("dt", {}, r[2]), h("dd", {}, r[1])])), h("h3", {}, "Eingabezeile"), h("dl", { class: "daten" }, [["36 mo K2", "Komposit zweiflächig an 36, Flächen MO"], ["36,37 E", "dieselbe Leistung für mehrere Zähne"], ["13-23 Rö", "ein Bereich am Zahnbogen"], ["Kon alles ruhig", "Leistung mit Bemerkung"]].map(([a, b]) => [h("dt", {}, a), h("dd", {}, b)])), h("p", {}, "Am Zahnschema geht dasselbe mit der Maus: Flächen anklicken, dann das Kürzel. Karteizeilen zum Ändern doppelklicken.")]);
}

async function abmelden() {
  if (aufnahmeLaeuft()) return fenster("Aufnahme läuft", h("p", {}, "Bitte zuerst die Aufnahme beenden."));
  await tun(() => api("POST", "/v1/abmelden"));
  sperren("");
}

function zeichne() {
  if (!Z.token || Z.imRundgang) return;
  if (Z.reiter === "chairside" && !chairsideAn()) Z.reiter = "zahnschema";
  // Rollposition der aktuellen Ansicht behalten
  const alt = wurzel.querySelector(".ansicht, .kal-rahmen"), oben = alt?.dataset.reiter === Z.reiter ? [wurzel.querySelector(".kal-rahmen")?.scrollTop, alt.scrollTop] : null;
  const p = Z.akte?.patient;
  document.title = p ? `${p.nachname} ${p.vorname} · Ordination` : "Heidler Ordination";
  const ansicht = (REITER.find(([k]) => k === Z.reiter)?.[4] ?? WEITERE[Z.reiter])();
  ansicht.dataset.reiter = Z.reiter;
  const aktiv = Z.reiter === "zahnschema" && Z.modus === "status" ? "status" : Z.reiter;
  const links = ["zahnschema", "planung"].includes(Z.reiter) ? linkeSpalte() : Z.reiter === "termine" ? kalenderLinks() : Z.akte && REITER.find(([k]) => k === Z.reiter)?.[3] ? linkeSpalte() : linksAllgemein();
  wurzel.replaceChildren(...[
    DEMO && h("div", { class: "demo-band" }, "Demo mit erfundenen Daten, Neuladen setzt zurück. ", h("button", { onclick: () => Z.rundgang() }, "Rundgang"), h("button", { onclick: abmelden }, "Person wechseln")),
    h("nav", { class: "reiter", "aria-label": "Hauptbereiche" }, reiter().map(([k, t, taste, person]) => h("button", { class: k === aktiv ? "an" : "", "aria-current": k === aktiv ? "page" : null, "data-reiter": k, disabled: (person && !Z.pid) || !imTeam(), onclick: () => wechsle(k) }, t, taste && h("small", {}, taste), k === "chairside" && Z.akte?.vorschlaege.length > 0 && h("small", { class: "zaehler", title: "Offene Vorschläge aus dem Gespräch" }, Z.akte.vorschlaege.length))), aufnahmeLeiste()),
    h("div", { class: "haupt" }, h("aside", { class: "links", "aria-label": "Werkzeuge" }, links), ansicht),
    h("footer", { class: "statuszeile" }, h("span", {}, Z.start.einstellungen.praxis_name), h("span", {}, `${wochentag(Z.start.heute)} ${tag(Z.start.heute)}`), h("span", {}, `Benutzer: ${Z.ich.kuerzel}`), Z.start.testmodus && !DEMO && h("span", { class: "marke rot" }, "Testmodus"), h("span", { class: "fueller" }), h("span", {}, `Version ${Z.start.version}`)),
  ].filter(Boolean));
  const rahmen = wurzel.querySelector(".kal-rahmen");
  if (oben) { if (rahmen) rahmen.scrollTop = oben[0] ?? 0; ansicht.scrollTop = oben[1]; } else if (rahmen) rahmen.scrollTop = Math.max(0, (rahmen.querySelector(".jetzt")?.offsetTop ?? 88) - 200);
  schmutzig = false;
}
Z.neuZeichnen = zeichne;

function sperren(hinweis) {
  Z.token = null;
  document.querySelectorAll("dialog").forEach((d) => d.close());
  anmeldung(wurzel, weiter, hinweis);
}
Z.sperren = sperren;

let letzter = null;
async function weiter() {
  if (!(await tun(startNeu))) return;
  sendeFehler();
  if (letzter && letzter !== Z.ich.benutzer_id) { Z.pid = null; Z.akte = null; Z.reiter = "suche"; }
  letzter = Z.ich.benutzer_id;
  if (!imTeam()) Z.reiter = "verwaltung";
  if (Z.pid) await tun(() => akteLaden());
  zeichne();
}

document.addEventListener("keydown", (e) => {
  const r = e.key.length > 1 && !e.ctrlKey && !e.altKey && !e.shiftKey && REITER.find((x) => x[2] === e.key);
  if (!Z.token || Z.imRundgang || !r) return;
  e.preventDefault();
  if (!document.querySelector("dialog[open]")) wechsle(r[0]);
});
wurzel.addEventListener("input", (e) => { if (e.target.closest(".stamm")) schmutzig = true; });
window.addEventListener("beforeunload", (e) => { if (schmutzig || aufnahmeLaeuft()) e.preventDefault(); });
// Über Mitternacht offene Fenster: Tagesdatum nachziehen
setInterval(async () => {
  if (!Z.token || DEMO) return;
  const jetzt = new Date().toLocaleDateString("sv-SE");
  if (jetzt !== Z.start.heute && !document.querySelector("dialog[open]")) { await tun(startNeu); zeichne(); }
}, 60000);

// Nur Demo: Übersicht aller Bereiche samt nachgestellter Einrichtung
Z.rundgang = async () => {
  const { rundgang } = await import("./rundgang.js");
  schmutzig = false;
  rundgang(wurzel, { weiter, wechsle, zurAnmeldung: () => sperren("") });
};

ueberwache(() => melde("Im Programm ist ein Fehler aufgetreten. Bitte prüfen, ob alles gespeichert ist.", "fehler", { nummer: "OH-8003" }));
anmeldung(wurzel, weiter);
