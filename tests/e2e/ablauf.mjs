// KANAL=msedge nimmt das installierte Edge (Windows).
// Klickt den ganzen Ablauf im Browser durch, gegen den Testmodus oder gegen die Demo.
//   node tests/e2e/ablauf.mjs https://localhost:8443 KOPPLUNGSCODE [Bilderordner]
//   node tests/e2e/ablauf.mjs http://localhost:8090/ demo [Bilderordner]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const [url, code, bilder] = process.argv.slice(2);
const demo = code === "demo";
const b = await chromium.launch({ channel: process.env.KANAL || undefined, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const kontext = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: bilder ? 2 : 1, locale: "de-AT", timezoneId: "Europe/Vienna" });
const s = await kontext.newPage();
s.setDefaultTimeout(8000);
const fehler = [];
s.on("pageerror", (e) => fehler.push(String(e)));
s.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && fehler.push(m.text()));
let nr = 0;
const bild = async (name) => { if (bilder) await s.screenshot({ path: `${bilder}/${String(++nr).padStart(2, "0")}-${name}.png` }); };
const schritt = async (name, fn) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e) { console.log(`✗ ${name}\n${e.message}`); await s.screenshot({ path: join(tmpdir(), "fehler.png") }); await b.close(); console.log(fehler.join("\n")); process.exit(1); }
};
const knopf = (name, wo = s) => wo.getByRole("button", { name, exact: true });
const meldung = (t) => s.locator(".meldung", { hasText: t }).waitFor();
const fenster = () => s.locator("dialog[open]").last();
const zeile = (t) => s.locator("#kartei-tabelle tbody tr", { hasText: t });

await s.goto(url);
if (!demo) {
  await schritt("koppeln", async () => { await s.getByLabel("Kopplungscode").fill(code); await knopf("Koppeln").click(); await s.getByLabel("PIN").waitFor(); });
  await schritt("falsche PIN, dann richtige", async () => {
    await s.getByText("DR-A").click();
    await s.getByLabel("PIN").fill("111111"); await s.keyboard.press("Enter"); await s.locator(".meldung.fehler").waitFor();
    await s.getByLabel("PIN").fill("482916"); await bild("anmeldung"); await s.keyboard.press("Enter");
  });
}
await schritt("suchen und öffnen", async () => {
  await s.getByLabel("Patient:innen suchen").fill("must an");
  await s.locator("tbody tr", { hasText: "Muster Anna" }).waitFor(); await bild("suche");
  await s.keyboard.press("Enter"); await s.locator("#eingabe").waitFor();
});
await schritt("Eingabezeile", async () => {
  await s.keyboard.type("36 mo K2"); await s.keyboard.press("Enter"); await meldung("K2 eingetragen");
  await zeile("Kompositfüllung zweiflächig").last().waitFor();
  await s.keyboard.type("37 K2"); await s.keyboard.press("Enter"); await meldung("Bitte die Flächen angeben");
  await knopf("XX").click();
});
await schritt("Zahnschema mit der Maus", async () => {
  await s.locator('[data-zahn="26"] .flaeche').nth(0).click(); await s.locator('[data-zahn="26"] .flaeche').nth(1).click();
  assert.equal(await s.locator("#eingabe [name=zaehne]").inputValue(), "26 OM");
  await s.locator('[data-code="K2"]').click(); await s.getByRole("cell", { name: "OM", exact: true }).first().waitFor();
  assert.equal(await s.locator('[data-zahn="26"] polygon[fill="#3d9fd3"]').count(), 2);
  await bild("zahnschema");
});
await schritt("ändern, löschen, Historie", async () => {
  await s.getByRole("cell", { name: "OM", exact: true }).first().dblclick(); await fenster().getByLabel("Honorar in €").fill("120,50"); await knopf("Speichern", fenster()).click(); await zeile("120,50").waitFor();
  const n = await s.locator("#kartei-tabelle tbody tr").count();
  await knopf("Historie").click(); await s.locator("tr.alt").first().waitFor();
  assert.equal(await s.locator("#kartei-tabelle tbody tr").count(), n + 1);
  await knopf("Historie").click();
});
await schritt("Heilkostenplan", async () => {
  await knopf("Neuer HK Plan").click(); await s.locator(".modus-plan").waitFor();
  await s.locator('[data-zahn="15"]').click(); await s.locator('[data-code="Pan"]').waitFor(); await s.getByRole("tab", { name: "Tech" }).click();
  await s.locator('[data-code="VMK"]').click(); await meldung("im Heilkostenplan");
  await s.keyboard.press("F6"); await s.getByRole("heading", { name: "Heilkostenpläne" }).waitFor(); await bild("planung");
  await s.locator(".hkp").last().getByRole("button", { name: "→ Kartei" }).click(); await meldung("In die Kartei übernommen");
});
await schritt("Altbefund", async () => {
  await s.keyboard.press("F5"); await s.locator('[data-zahn="47"]').click(); await knopf("Krone").click(); await meldung("Krone gespeichert"); await bild("status");
});
await schritt("Honorarnote und Zahlung", async () => {
  await s.keyboard.press("F8"); await knopf("Honorarnote erstellen", s.locator(".ansicht")).click(); await knopf("Honorarnote erstellen", fenster()).click();
  await s.frameLocator("iframe.vorschau").getByText("Honorarnote 20").first().waitFor(); await bild("honorarnote");
  await knopf("Schließen", fenster().locator(".fenster-fuss")).click();
  await knopf("Zahlung").first().click(); await knopf("Buchen", fenster()).click(); await meldung("Zahlung gebucht"); await s.locator(".status.bezahlt").first().waitFor(); await bild("finanz");
});
await schritt("Paro", async () => {
  await s.keyboard.press("F10"); await s.locator(".st").first().click(); await s.keyboard.type("3b5627"); await knopf("Als Messung von heute speichern").click(); await meldung("gespeichert");
  assert.match(await s.locator(".kopfzeile b").textContent(), /ab 4 mm/); await bild("paro");
});
await schritt("Kalender", async () => {
  await s.keyboard.press("F9"); await s.locator(".termin").first().waitFor();
  const vorher = await s.locator(".termin").count();
  await knopf("Terminsuche").click(); await knopf("Suchen", fenster()).click(); await fenster().locator(".freie button").nth(3).click();
  await knopf("Speichern", fenster()).click(); await meldung("Termin gespeichert");
  await s.locator(".termin", { hasText: "Muster" }).first().click(); await knopf("Wartet", fenster()).click(); await s.locator(".warte.wartet", { hasText: "Muster" }).waitFor();
  assert.ok((await s.locator(".termin").count()) >= vorher);
  await s.locator(".spalte.heute").last().click({ position: { x: 20, y: 990 } }); await fenster().getByLabel("Patient:in").fill("beisp"); await fenster().locator(".treffer button").first().click(); await knopf("Speichern", fenster()).click(); await meldung("Termin gespeichert");
  await bild("kalender");
  await s.locator(".spalte.heute .termin", { hasText: "Beispiel" }).nth(1).waitFor(); await s.locator(".meldung").waitFor({ state: "detached" }); // erst ziehen, wenn neu gezeichnet ist
  const q = s.locator(".termin", { hasText: "Beispiel" }).first(), oben = await q.evaluate((e) => e.style.top), tag = await q.evaluate((e) => e.parentElement.dataset.datum);
  await q.evaluate((e) => e.scrollIntoView({ block: "center" })); // sonst rollt der Browser mitten im Ziehen
  await q.dragTo(s.locator(`.spalte[data-datum="${tag}"][data-raum]`).last(), { targetPosition: { x: 20, y: 440 } });
  const trotzdem = knopf("Trotzdem eintragen"); await trotzdem.or(s.locator(".meldung")).waitFor(); if (await trotzdem.count()) await trotzdem.click(); // je nach Uhrzeit liegt dort schon etwas
  await meldung("Termin gespeichert");
  await s.waitForFunction((alt) => { const t = [...document.querySelectorAll(".termin")].find((e) => e.textContent.includes("Beispiel")); return t && t.style.top !== alt; }, oben); // die Meldung kommt vor dem Neuzeichnen
});
const ausKalender = async () => { await s.keyboard.press("F9"); await s.locator(".spalte.heute .termin", { hasText: "Muster Anna" }).first().click(); await bild("termin-aufnahme"); await knopf("Aufnahme starten", fenster()).click(); };
await schritt("Chairside: Einwilligung bis Entwurf", async () => {
  if (demo) await ausKalender();
  else { await s.locator('[data-reiter="chairside"]').click(); await knopf("Unterschrift auf Papier liegt vor").click(); await knopf("Beispielgespräch verwenden").click(); }
  await s.locator(".rueckfrage").first().waitFor({ timeout: 25000 }); await bild("chairside");
  await knopf("26").click(); await s.locator(".rueckfrage.fertig").waitFor(); await knopf("Passt so").click(); await s.getByRole("heading", { name: "Eintrag prüfen und freigeben" }).waitFor();
  await knopf("Text ändern").click(); const f = s.getByLabel("Kurzfassung"); await f.fill("Füllung 36 MO erneuert, Platzhalter."); await f.blur(); await meldung("Gespeichert"); await knopf("Bearbeiten beenden").click();
});
await schritt("Chairside: Freigabe in die Kartei", async () => {
  await s.getByLabel("Mit PIN freigeben").fill("482916"); await knopf("Freigeben und in die Kartei").click(); await meldung("Freigegeben");
  const v = (art) => s.locator(`.vorschlag[data-art=${art}]`);
  await v("termin").locator(".freie button").first().waitFor(); await bild("vorschlaege");
  await knopf("Ins Zahnschema", v("befund")).click(); await meldung("Ins Zahnschema übernommen"); await v("befund").waitFor({ state: "detached" });
  await knopf("Heilkostenplan anlegen", v("plan")).click(); await meldung("Heilkostenplan angelegt"); await v("plan").waitFor({ state: "detached" });
  await v("termin").locator(".freie button").first().click(); await meldung("eingetragen"); await v("termin").waitFor({ state: "detached" });
  await s.keyboard.press("F6"); await s.waitForFunction(() => [...document.querySelectorAll(".hkp input")].some((e) => e.value.startsWith("Aus Gespräch vom"))); await bild("plan-aus-gespraech");
  await s.keyboard.press("F5"); await zeile("Altbefund: Karies").filter({ hasText: "14StatD" }).waitFor(); await s.keyboard.press("F4");
  await zeile("Füllung 36 MO erneuert, Platzhalter.").waitFor(); assert.ok((await s.locator("tr.ausgespraech").count()) >= 3); await bild("kartei-nach-freigabe");
});
if (!demo) {
  await schritt("Aufnahme mit Mikrofon", async () => {
    await ausKalender(); await s.locator(".pegel").first().waitFor();
    await s.waitForFunction(() => document.querySelector("#aufnahme-zeit")?.textContent >= "0:03"); await knopf("Aufnahme beenden").click(); await s.getByText("Sprache wird erkannt").first().waitFor({ timeout: 15000 });
    await knopf("Verwerfen").first().click(); await knopf("Verwerfen", fenster()).click(); await meldung("Verworfen");
  });
}
await schritt("Stammdaten", async () => {
  await s.keyboard.press("F7"); await s.getByLabel("Beruf").fill("Platzhalterberuf"); await s.keyboard.press("F3"); await fenster().getByText("noch nicht gespeichert").waitFor(); await knopf("Abbrechen", fenster()).click();
  await knopf("Speichern").click(); await meldung("Stammdaten gespeichert"); await bild("stammdaten");
});
await schritt("Dokument", async () => {
  await s.locator('[data-reiter="dokumente"]').click(); await s.locator("input[type=file]").setInputFiles({ name: "Röntgen Test.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await knopf("Röntgen Test.png").click(); await s.locator("dialog img").waitFor(); await s.waitForFunction(() => document.querySelector("dialog img").naturalWidth === 1); await s.keyboard.press("Escape");
});
await schritt("Listen", async () => {
  await s.locator('[data-reiter="pattermine"]').click(); await s.getByRole("heading", { name: "Termine" }).waitFor(); await s.keyboard.press("F2"); await s.getByRole("heading", { name: "KFO-Verlauf" }).waitFor();
  await s.keyboard.press("F3"); await knopf("Tagesliste").click(); await s.locator(".gruppe").first().waitFor(); await bild("tagesliste");
  await knopf("Finanzverwaltung").click(); await s.getByRole("heading", { name: "Offene Posten" }).waitFor();
  for (const t of ["Freigaben", "Aufgaben", "Recall-Liste", "Kurzhilfe"]) { await knopf(t).click(); await fenster().waitFor(); await s.keyboard.press("Escape"); }
  await knopf("Verwaltung").click(); await knopf("Leistungen und Preise").click(); await s.locator("tr", { hasText: "Vollkeramikkrone" }).waitFor(); await bild("leistungen");
});
await schritt("Chairside aus und wieder ein", async () => {
  const als = async (wer, pin) => { if (demo) return; await s.keyboard.press("F3"); await knopf("Abmelden").click(); await s.getByText(wer, { exact: true }).click(); await s.getByLabel("PIN").fill(pin); await s.keyboard.press("Enter"); };
  await als("ADMIN", "907153"); await knopf("Verwaltung").click();
  const bereich = knopf("Chairside", s.locator(".verwaltung nav"));
  await bereich.click(); await knopf("Ausschalten").waitFor(); await bild("schalter"); await knopf("Ausschalten").click(); await fenster().waitFor(); await bild("ausschalten"); await knopf("Ausschalten", fenster()).click(); await meldung("Chairside ist ausgeschaltet");
  await s.locator('[data-reiter="chairside"]').waitFor({ state: "detached" }); await bild("ausgeschaltet");
  await als("DR-A", "482916"); await s.locator(".reiter").waitFor(); assert.equal(await s.locator('[data-reiter="chairside"]').count(), 0);
  await s.keyboard.press("F9"); await s.locator(".spalte.heute .termin", { hasText: "Beispiel Bernd" }).first().click(); await knopf("Akte öffnen", fenster()).waitFor(); assert.equal(await knopf("Aufnahme starten", fenster()).count(), 0); await s.keyboard.press("Escape");
  await s.keyboard.press("F3"); assert.equal(await knopf("Freigaben").count(), 0); await als("ADMIN", "907153"); await knopf("Verwaltung").click(); await bereich.click(); await knopf("Einschalten").click(); await meldung("Chairside ist eingeschaltet"); await s.locator('[data-reiter="chairside"]').waitFor();
});
if (demo) await schritt("Umstieg von Softdent", async () => {
  await knopf("Umstieg von Softdent").click(); await knopf("Beispiellisten verwenden").click(); await s.getByText("Nicht übernommene Zeilen").waitFor(); await bild("umstieg-probe");
  await knopf("Jetzt übernehmen").click(); await s.getByText("Übernommen. Patient:innen: 2 neu").waitFor(); await bild("umstieg-fertig");
  await s.keyboard.press("F3"); await s.getByLabel("Patient:innen suchen").fill("501"); await s.locator("tbody tr", { hasText: "Softdent Sabine" }).waitFor(); await s.keyboard.press("Enter"); await zeile("Sonderleistung").waitFor(); await bild("umstieg-kartei");
});
await b.close();
assert.deepEqual(fehler, []);
console.log("Alles durchgelaufen, keine Fehler in der Konsole.");
