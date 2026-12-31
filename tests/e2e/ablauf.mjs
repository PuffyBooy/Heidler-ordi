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
/** Absichtliche Serverfehler stehen als „status of 500“ in der Konsole und zählen nicht. */
const ohne500 = () => { for (let i = fehler.length - 1; i >= 0; i--) if (/status of 500/.test(fehler[i])) fehler.splice(i, 1); };
const knopf = (name, wo = s) => wo.getByRole("button", { name, exact: true });
const meldung = (t) => s.locator(".meldung", { hasText: t }).waitFor();
const fenster = () => s.locator("dialog[open]").last();
const zeile = (t) => s.locator("#kartei-tabelle tbody tr", { hasText: t });

await s.goto(url);
if (demo) await schritt("Einrichtung ansehen und koppeln", async () => {
  await bild("anmeldung"); await knopf("Rundgang durch alle Bereiche").click(); await s.getByRole("heading", { name: "Rundgang" }).waitFor(); await bild("rundgang");
  await s.locator(".stationen button", { hasText: "Server einrichten" }).click(); await bild("server-starten"); await knopf("server-einrichten.cmd").click(); await knopf("Ja").click();
  await s.getByText("Für die anderen Rechner den Ordner kopieren").waitFor(); await bild("server-konsole"); await knopf("Weiter").click(); await s.getByText("Ordi Sicherung").waitFor(); await bild("server-laeuft");
  await knopf("Weiter").click(); await knopf("Weiter").click(); await knopf("arbeitsplatz-einrichten.cmd").click(); await s.getByText("Verbindung zum Server geprüft.").waitFor(); await knopf("Weiter").click(); await bild("desktop");
  await knopf("Ordination Heidler").click(); await s.getByLabel("Kopplungscode").fill("FALSCH"); await knopf("Koppeln").click(); await meldung("Kopplungscode ist ungültig");
  await s.locator(".test-pins button").click(); await bild("koppeln"); await knopf("Koppeln").click(); await s.getByText("Arbeitsplatz: Neuer Arbeitsplatz").waitFor();
});
else await schritt("koppeln", async () => { await s.getByLabel("Kopplungscode").fill(code); await knopf("Koppeln").click(); await s.getByLabel("PIN").waitFor(); });
await schritt("falsche PIN, dann richtige", async () => {
  await s.getByText("DR-A", { exact: true }).click();
  await s.getByLabel("PIN").fill("111111"); await s.keyboard.press("Enter"); await s.locator(".meldung.fehler").waitFor();
  await s.getByLabel("PIN").fill("482916"); await bild("pin"); await s.keyboard.press("Enter");
});
await schritt("suchen und öffnen", async () => {
  await s.getByLabel("Patient:innen suchen").fill("must an");
  const nur = async (n) => { await s.waitForFunction((x) => { const z = [...document.querySelectorAll("tbody tr")]; return z.length === 1 && z[0].textContent.includes(x); }, n); };
  await nur("Muster Anna"); await bild("suche");
  // Schneller getippt, als der Server antwortet: Enter wartet auf die passende Liste und öffnet nicht die alte erste Zeile
  await s.getByLabel("Patient:innen suchen").fill("beisp"); await nur("Beispiel Bernd");
  await s.route(/patienten\?suche=must/, async (r) => { await new Promise((f) => setTimeout(f, 500)); await r.continue(); });
  await s.getByLabel("Patient:innen suchen").fill("must an"); await s.keyboard.press("Enter"); await s.locator("#eingabe").waitFor();
  assert.match(await s.locator(".pat-name").textContent(), /MUSTER/); await s.unroute(/patienten\?suche=must/);
  for (const t of ["Allergien", "Erkrankungen", "Medikamente"]) await s.locator(".warnung span", { hasText: t }).waitFor();
});
await schritt("Eingabezeile", async () => {
  const vorher = await zeile("Kompositfüllung zweiflächig").count();
  await s.keyboard.type("36 mo K2"); await s.keyboard.press("Enter"); await meldung("K2 eingetragen");
  await zeile("Kompositfüllung zweiflächig").nth(vorher).waitFor(); // erst weitertippen, wenn neu gezeichnet ist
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
  // je nach Uhrzeit liegt dort schon etwas
  const gespeichert = async () => { const trotzdem = knopf("Trotzdem eintragen"); await trotzdem.or(s.locator(".meldung")).waitFor(); if (await trotzdem.count()) await trotzdem.click(); await meldung("Termin gespeichert"); };
  await s.keyboard.press("F9"); await s.locator(".termin").first().waitFor();
  const vorher = await s.locator(".termin").count();
  await knopf("Terminsuche").click(); await knopf("Suchen", fenster()).click(); await fenster().locator(".freie button").nth(3).click();
  await knopf("Speichern", fenster()).click(); await meldung("Termin gespeichert");
  await s.locator(".termin", { hasText: "Muster" }).first().click(); await knopf("Wartet", fenster()).click(); await s.locator(".warte.wartet", { hasText: "Muster" }).waitFor();
  assert.ok((await s.locator(".termin").count()) >= vorher);
  await s.locator(".spalte.heute").last().click({ position: { x: 20, y: 990 } }); await fenster().getByLabel("Patient:in").fill("beisp"); await fenster().locator(".treffer button").first().click(); await s.locator(".meldung").waitFor({ state: "detached" }); await knopf("Speichern", fenster()).click(); await gespeichert();
  await bild("kalender");
  await s.locator(".spalte.heute .termin", { hasText: "Beispiel" }).nth(1).waitFor(); await s.locator(".meldung").waitFor({ state: "detached" }); // erst ziehen, wenn neu gezeichnet ist
  const q = s.locator(".termin", { hasText: "Beispiel" }).first(), oben = await q.evaluate((e) => e.style.top), tag = await q.evaluate((e) => e.parentElement.dataset.datum);
  await q.evaluate((e) => e.scrollIntoView({ block: "center" })); // sonst rollt der Browser mitten im Ziehen
  await q.dragTo(s.locator(`.spalte[data-datum="${tag}"][data-raum]`).last(), { targetPosition: { x: 20, y: 440 } });
  await gespeichert();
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
  if (demo) { await s.getByRole("link", { name: "Honorar-Richtlinien 2027" }).waitFor(); await s.locator("tr", { hasText: "Vollkeramikkrone" }).getByText(/^1.376,00$/).waitFor(); }
});
const als = async (wer, pin) => { await s.keyboard.press("F3"); await knopf("Abmelden").click(); await s.getByText(wer, { exact: true }).click(); await s.getByLabel("PIN").fill(pin); await s.keyboard.press("Enter"); };
await schritt("Chairside aus und wieder ein", async () => {
  await als("ADMIN", "907153"); await knopf("Verwaltung").click();
  const bereich = knopf("Chairside", s.locator(".verwaltung nav"));
  await bereich.click(); await knopf("Ausschalten").waitFor(); await bild("schalter"); await knopf("Ausschalten").click(); await fenster().waitFor(); await bild("ausschalten"); await knopf("Ausschalten", fenster()).click(); await meldung("Chairside ist ausgeschaltet");
  await s.locator('[data-reiter="chairside"]').waitFor({ state: "detached" }); await bild("ausgeschaltet");
  await als("DR-A", "482916"); await s.locator(".reiter").waitFor(); assert.equal(await s.locator('[data-reiter="chairside"]').count(), 0);
  await s.keyboard.press("F9"); await s.locator(".spalte.heute .termin", { hasText: "Beispiel Bernd" }).first().click(); await knopf("Akte öffnen", fenster()).waitFor(); assert.equal(await knopf("Aufnahme starten", fenster()).count(), 0); await s.keyboard.press("Escape");
  await s.keyboard.press("F3"); assert.equal(await knopf("Freigaben").count(), 0); await als("ADMIN", "907153"); await knopf("Verwaltung").click(); await bereich.click(); await knopf("Einschalten").click(); await meldung("Chairside ist eingeschaltet"); await s.locator('[data-reiter="chairside"]').waitFor();
});
await schritt("SMS-Erinnerung", async () => {
  await knopf("SMS-Erinnerung").click(); await s.getByRole("heading", { name: "Zugang zu websms" }).waitFor();
  if (!demo) {
    await knopf("Einschalten").click(); await meldung("fehlt die Telefonnummer der Ordination");
    await knopf("Ordination").click(); await s.getByLabel("Telefon").fill("01 000 00 00"); await knopf("Speichern").click(); await meldung("Gespeichert");
    await knopf("SMS-Erinnerung").click(); await knopf("Einschalten").click(); await meldung("SMS-Erinnerung ist eingeschaltet");
  }
  await knopf("Ausschalten").waitFor(); await s.getByLabel("Mobilnummer für den Test").fill("0664 000 00 01"); await knopf("Test-SMS senden").click();
  await s.getByText("Nachgestellt, es wurde nichts verschickt.").waitFor({ timeout: 15000 }); await bild("sms");
  // Mittwoch nächster Woche: nie zu kurzfristig
  await als("DR-A", "482916"); await s.locator(".reiter").waitFor(); await s.keyboard.press("F9"); await knopf("Neuer Termin").click();
  const m = new Date(); m.setDate(m.getDate() - ((m.getDay() + 6) % 7) + 9);
  await fenster().getByLabel("Datum").fill(m.toLocaleDateString("sv-SE")); await fenster().getByLabel("Von").fill("14:00"); await fenster().getByLabel("Bis").fill("14:45"); await fenster().getByLabel("Patient:in").fill("beisp"); await fenster().locator(".treffer button").first().click();
  await knopf("Speichern", fenster()).click(); await meldung("Termin gespeichert"); await knopf("Weiter blättern").click(); await s.locator(".termin", { hasText: "Beispiel" }).first().click();
  await fenster().getByText(demo ? "SMS-Erinnerung: geplant für Di" : "fehlt die Einwilligung").waitFor(); await bild("sms-termin"); await knopf("Abbrechen", fenster()).click();
  await als("ADMIN", "907153"); await knopf("Verwaltung").click();
});
if (demo) await schritt("Umstieg von Softdent", async () => {
  await knopf("Umstieg von Softdent").click(); await knopf("Beispiellisten verwenden").click(); await s.getByText("Nicht übernommene Zeilen").waitFor(); await bild("umstieg-probe");
  await knopf("Jetzt übernehmen").click(); await s.getByText("Übernommen. Patient:innen: 2 neu").waitFor(); await bild("umstieg-fertig");
  await als("DR-A", "482916"); await s.getByLabel("Patient:innen suchen").fill("501"); await s.locator("tbody tr", { hasText: "Softdent Sabine" }).waitFor(); await s.keyboard.press("Enter"); await zeile("Sonderleistung").waitFor(); await bild("umstieg-kartei");
});
await schritt("Rollen, Sperre und Server", async () => {
  const an = async (wer, pin) => { await s.locator(".kacheln").getByText(wer, { exact: true }).click(); await s.getByLabel("PIN").fill(pin); await s.keyboard.press("Enter"); };
  await s.keyboard.press("F3"); await knopf("Abmelden").click();
  await an("AS-B", "735104"); await s.locator(".reiter").waitFor(); await s.keyboard.press("F3"); await knopf("Verwaltung").click(); assert.equal(await knopf("Personen").count(), 0);
  await knopf("Abmelden").click(); for (let i = 0; i < 5; i++) { await an("AS-B", "111112"); await meldung("Kürzel oder PIN falsch"); await s.locator(".meldung").evaluate((e) => e.remove()); } await an("AS-B", "735104"); await meldung("Anmeldung gesperrt"); await bild("gesperrt");
  await an("ADMIN", "907153"); await knopf("Personen").click(); await bild("personen"); await knopf("Entsperren").click(); await meldung("Entsperrt");
  await knopf("Neue Person").click(); const f = fenster(); await f.getByLabel("Name").fill("Assistenz Platzhalter C"); await f.getByLabel("Kürzel").fill("as-c"); await f.getByLabel("PIN (6 Ziffern)").fill("604815"); await f.getByLabel("Assistenz", { exact: true }).check(); await knopf("Anlegen", f).click(); await s.getByRole("cell", { name: "AS-C" }).waitFor();
  await knopf("Arbeitsplätze").click(); await knopf("Neuer Arbeitsplatz").click(); await fenster().getByLabel("Name").fill("Labor"); await knopf("Code erzeugen", fenster()).click(); await s.locator(".gross-code").waitFor(); await bild("kopplungscode"); await s.keyboard.press("Escape");
  await knopf("Server").click(); await s.getByRole("heading", { name: "Protokoll" }).waitFor(); await bild("server"); await s.getByRole("cell", { name: "Person entsperrt" }).first().waitFor(); await knopf("Protokoll prüfen").click(); await meldung("lückenlos");
  await knopf("Abmelden").click(); await an("AS-C", "604815"); await s.getByLabel("Patient:innen suchen").waitFor();
});
await schritt("Fehler-Tracking: melden, finden, erledigen", async () => {
  await s.keyboard.press("F3"); await knopf("Abmelden").click(); await s.locator(".kacheln").getByText("ADMIN", { exact: true }).click(); await s.getByLabel("PIN").fill("907153"); await s.keyboard.press("Enter");
  const nav = s.locator(".verwaltung nav button", { hasText: "Fehler" }), reihe = (t) => s.locator(".verw-inhalt tbody tr[tabindex]", { hasText: t });
  await nav.click(); await knopf("Testfehler auslösen").click(); await s.locator(".meldung .fehlernr", { hasText: "OH-9001 · Vorfall" }).waitFor();
  const vorfall = (await s.locator(".meldung .fehlernr").textContent()).split("Vorfall ")[1]; await reihe("OH-9001").waitFor(); await bild("fehler"); ohne500();
  // Programmfehler im Browser: kommt an, aber ohne den Meldungstext
  await s.evaluate(() => { setTimeout(() => { throw new TypeError("Muster Anna 1960"); }); }); await meldung("Im Programm ist ein Fehler aufgetreten");
  assert.match(fehler.pop(), /Muster Anna/); await s.waitForTimeout(300); await nav.click(); await reihe("OH-8003").first().click(); await fenster().getByText("TypeError").waitFor();
  assert.ok(!(await fenster().textContent()).includes("Muster")); await s.keyboard.press("Escape");
  await s.getByLabel("Code oder Vorfallnummer").fill(vorfall.toLowerCase()); assert.equal(await reihe("").count(), 1); await reihe("OH-9001").click(); await fenster().getByText("testfehler").first().waitFor(); await bild("fehlerbericht");
  await knopf("Erledigt", fenster()).click(); await meldung("Gespeichert"); await s.getByText("Dazu ist nichts gespeichert.").waitFor();
  await s.getByLabel("Code oder Vorfallnummer").fill("2104"); await s.getByText("Leistung braucht Flächen").waitFor(); await s.getByLabel("Code oder Vorfallnummer").fill("");
});
if (demo) await schritt("Rundgang: jede Station", async () => {
  const oeffne = async () => { if (await knopf("Rundgang").count()) await knopf("Rundgang").click(); else await knopf("Rundgang durch alle Bereiche").click(); await s.locator(".stationen").waitFor(); };
  await oeffne(); const n = await s.locator(".stationen button").count(); assert.ok(n >= 28);
  for (let i = 0; i < n; i++) {
    const k = s.locator(".stationen button").nth(i), t = await k.locator("b").textContent(); await k.click(); await s.locator(".rundgang").waitFor({ state: "detached" });
    await s.waitForTimeout(150); assert.equal(await s.locator(".meldung.fehler").count(), 0, t); assert.ok((await s.locator("#app").textContent()).length > 80, t);
    if (await s.locator("dialog[open]").count()) await s.keyboard.press("Escape");
    await oeffne();
  }
});
await b.close();
assert.deepEqual(fehler, []);
console.log("Alles durchgelaufen, keine Fehler in der Konsole.");
