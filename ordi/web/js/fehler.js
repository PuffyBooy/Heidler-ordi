// Fehler der Oberfläche sammeln und an den eigenen Server melden. Nur Fehlertyp und Stelle im Programm,
// nie der Meldungstext: Browser schreiben dort Inhalte hinein, also womöglich Patientendaten.
import { DEMO, Z, h } from "./kern.js";

const HOECHSTENS = 50; // je Fenster, damit eine Schleife den Server nicht flutet
let wartend = new Map(), gemeldet = 0, sendet = false;

/** Stellen aus dem Stapel, z. B. „kartei.js:120 oeffne“. Innerste zuerst. */
export function stellen(stapel) {
  return String(stapel ?? "").split("\n").map((z) => z.match(/^\s*at (?:async )?(?:([\w.$<>]{1,60}) )?.*?\/js\/([\w-]{1,40}\.js)(?:\?[^:]*)?:(\d+):\d+\)?$/)).filter(Boolean)
    .slice(0, 8).map(([, fn, datei, zeile]) => `${datei}:${zeile}${fn ? ` ${fn}` : ""}`);
}

/** Merkt einen Fehler vor und schickt ihn, sobald jemand angemeldet und der Server erreichbar ist. */
export function merke(schluessel, e) {
  const m = { schluessel, typ: /^\w{1,40}$/.test(e?.name ?? "") ? e.name : "", bereich: /^[a-z]{1,20}$/.test(Z.reiter) ? Z.reiter : "", spur: stellen(e?.stack) };
  const k = JSON.stringify(m), alt = wartend.get(k);
  if (alt) alt.anzahl = Math.min(1000, alt.anzahl + 1);
  else if (gemeldet + wartend.size < HOECHSTENS) wartend.set(k, { ...m, anzahl: 1 });
  if (schluessel !== "server_nicht_erreichbar") sendeFehler();
}

export async function sendeFehler() {
  if (sendet || !Z.token || !wartend.size) return;
  sendet = true;
  const stapel = wartend;
  wartend = new Map();
  try {
    for (const [k, m] of stapel) {
      // absichtlich nicht über api(): ein Fehler beim Melden darf keinen neuen auslösen
      if (DEMO) await (await import("./demo.js")).demoApi("POST", "/ordi/fehler", m);
      else await fetch("/api/ordi/fehler", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${Z.token}` }, body: JSON.stringify(m) });
      stapel.delete(k); gemeldet++;
    }
  } catch { for (const [k, m] of stapel) if (!wartend.has(k)) wartend.set(k, m); } finally { sendet = false; }
}

/** Code und Vorfallnummer, wie sie überall am Bildschirm stehen. */
export const nummerText = (e) => [e?.nummer, e?.vorfall && `Vorfall ${e.vorfall}`].filter(Boolean).join(" · ");
export const nummerZeile = (e) => (nummerText(e) ? h("small", { class: "fehlernr" }, nummerText(e)) : null);

/** Fängt alles, was sonst nur in der Browser-Konsole stünde. */
export function ueberwache(zeige) {
  window.addEventListener("error", (ev) => {
    if (ev.error) { merke("oberflaeche_fehler", ev.error); zeige(); } else if (ev.target?.tagName === "SCRIPT" || ev.target?.tagName === "LINK") merke("datei_nicht_geladen");
  }, true);
  window.addEventListener("unhandledrejection", (ev) => {
    if (ev.reason?.nummer) return; // Antwort des Servers, dort schon bekannt
    merke("oberflaeche_fehler", ev.reason); zeige();
  });
}
