// Nur Demo: Übersicht aller Bereiche und die Einrichtung von Server und Arbeitsplatz, nachgestellt.
// Die Texte der Konsole stehen so in windows/*.ps1; tests/rundgang.test.mjs vergleicht die Schritte.
import { Z, api, h, isoTag, plusTage, tun } from "./kern.js";
import { zeigeNeuenPlatz } from "./anmeldung.js";
import { oeffne } from "./kartei.js";
import { aufnahmeAusTermin } from "./chairside.js";
import { recallFenster, zeigeBereich } from "./verwaltung.js";

const FINGERABDRUCK = "D3".repeat(20); // erfunden
const S = (t) => ["schritt", `\n== ${t}`], T = (t) => ["", t], G = (t) => ["gut", t], A = (t) => ["achtung", t];

/** Ausgabe der Skripte, wie sie am Bildschirm steht. `code` ist ein Kopplungscode, der in der Demo wirklich gilt. */
export const KONSOLE = {
  server: (code) => [S("Programm kopieren"), S("Python und Pakete installieren"), S("Einstellungen und Zugriffsrechte"), S("Datenbank und Schlüssel anlegen"),
    T("Jetzt die PIN für das Verwaltungskonto ADMIN festlegen (6 Ziffern)."), T("PIN für ADMIN (6 Ziffern): ······"), T("Eingerichtet in C:\\ProgramData\\Ordi\\daten"),
    S("Start mit Windows und tägliche Sicherung"), S("Firewall"), S("Server starten"), S("Paket für die Arbeitsplätze"), T("Server:        https://ORDI-SERVER:8443"), T(`Fingerabdruck: ${FINGERABDRUCK}`), G("Symbol am Desktop angelegt: Ordination Heidler"), G("Verbindung zum Server geprüft."),
    G("\nDer Server läuft: https://ORDI-SERVER:8443"), T("Sicherung täglich um 20:30 nach C:\\OrdiSicherung"), T(`Kopplungscode: ${code}`), T("Diesen Code beim ersten Öffnen eingeben (gilt 10 Minuten)."),
    A("\nWICHTIG: C:\\ProgramData\\Ordi\\daten\\hauptschluessel.bin auf einen USB-Stick kopieren und versperrt aufbewahren."), A("Ohne diese Datei ist keine Sicherung lesbar."), T("Für die anderen Rechner den Ordner kopieren: C:\\Program Files\\Ordi\\arbeitsplatz")],
  arbeitsplatz: () => [T("Server:        https://ORDI-SERVER:8443"), T(`Fingerabdruck: ${FINGERABDRUCK}`), T("Dieser Rechner vertraut danach dem Zertifikat des Ordinationsservers."), T("Stimmt der Fingerabdruck mit der Anzeige am Server überein? (j/n): j"), G("Symbol am Desktop angelegt: Ordination Heidler"), G("Verbindung zum Server geprüft.")],
  sprache: () => [T("PS C:\\Ordi> powershell -ExecutionPolicy Bypass -File windows\\server-einrichten.ps1 -MitSprache"), S("Daten vor der Aktualisierung sichern"), S("Programm kopieren"), S("Python und Pakete installieren"), S("Einstellungen und Zugriffsrechte"), S("Spracherkennung laden (das kann dauern)"), S("Start mit Windows und tägliche Sicherung"), S("Firewall"), S("Server starten"), S("Paket für die Arbeitsplätze"), G("\nDer Server läuft: https://ORDI-SERVER:8443"), T("\nPS C:\\Ordi> ollama pull qwen3.5:9b"), G("success")],
  neu: () => [S("Daten vor der Aktualisierung sichern"), T(`Gesichert: C:\\OrdiSicherung\\${ordner(0, "141205")}`), S("Programm kopieren"), S("Python und Pakete installieren"), S("Einstellungen und Zugriffsrechte"), S("Start mit Windows und tägliche Sicherung"), S("Firewall"), S("Server starten"), S("Paket für die Arbeitsplätze"), G("\nDer Server läuft: https://ORDI-SERVER:8443")],
};
const ordner = (tage, zeit = "203000") => `ordi-${plusTage(isoTag(new Date()), -tage).replaceAll("-", "")}-${zeit}`;

// ── Nachgestellte Fenster ────────────────────────────────────────────────
const fensterchen = (titel, inhalt, klasse = "") => h("div", { class: `win ${klasse}` }, h("header", {}, titel), inhalt);
/** Explorer: [Name, Art], die Datei mit `los` startet den nächsten Schritt. */
const explorer = (pfad, dateien, los) => fensterchen(pfad, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Typ"))), h("tbody", {}, dateien.map(([n, art, an]) => h("tr", { class: an ? "an" : "" }, h("td", {}, an && los ? h("button", { class: "datei verweis", onclick: los }, n) : n), h("td", {}, art))))));
function konsole(zeilen) {
  const pre = h("pre", { tabindex: 0 });
  const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dazu = ([klasse, text]) => { pre.append(h("span", { class: klasse }, `${text}\n`)); };
  if (ruhig) zeilen.forEach(dazu);
  else { let i = 0; const t = setInterval(() => { dazu(zeilen[i++]); if (i === zeilen.length || !pre.isConnected) clearInterval(t); }, 180); dazu(zeilen[i++]); }
  return fensterchen("Administrator: Windows PowerShell", pre, "konsole");
}
const tabelle = (kopf, zeilen) => h("table", {}, h("thead", {}, h("tr", {}, kopf.map((k) => h("th", {}, k)))), h("tbody", {}, zeilen.map((z) => h("tr", {}, z.map((x) => h("td", {}, x))))));

// ── Einrichtung: [Gruppe, Titel, Erklärung, Bild(weiter)] ────────────────
const SCHRITTE = [
  ["Server", "Herunterladen und starten", "Das Programm kommt als ZIP. Entpacken und server-einrichten.cmd doppelklicken.", (weiter) => explorer("Heidler-ordi › windows", [["arbeitsplatz-einrichten.cmd", "Windows-Befehlsskript"], ["ausprobieren.cmd", "Windows-Befehlsskript"], ["ordi.beispiel.toml", "TOML-Datei"], ["server-einrichten.cmd", "Windows-Befehlsskript", true], ["softdent-pruefen.cmd", "Windows-Befehlsskript"]], weiter)],
  ["Server", "Administratorrechte", "Windows fragt einmal nach, weil Programme, Firewall und Autostart eingerichtet werden.", (weiter) => fensterchen("Benutzerkontensteuerung", h("div", {}, h("p", {}, "Möchten Sie zulassen, dass durch diese App Änderungen an Ihrem Gerät vorgenommen werden?"), h("p", {}, h("b", {}, "Windows PowerShell"), h("br"), "Verifizierter Herausgeber: Microsoft Windows"), h("div", { class: "knoepfe" }, h("button", { class: "haupt", onclick: weiter }, "Ja"), h("button", { disabled: true }, "Nein"))), "abfrage")],
  ["Server", "Das Skript richtet alles ein", "Es braucht nur eine Eingabe: die PIN für das Verwaltungskonto. Am Ende steht der Kopplungscode für den ersten Arbeitsplatz.", async () => konsole(KONSOLE.server((await api("GET", "/demo/kopplungscode")).code))],
  ["Server", "Was danach läuft", "Der Server startet mit Windows, auch wenn niemand angemeldet ist. Er ist nur aus dem eigenen Netz erreichbar.", () => [fensterchen("Aufgabenplanung", tabelle(["Name", "Status", "Trigger", "Konto"], [["Ordi Server", "Wird ausgeführt", "Beim Systemstart", "Lokaler Dienst"], ["Ordi Sicherung", "Bereit", "Jeden Tag um 20:30", "Lokaler Dienst"]])), h("br"), fensterchen("Wo was liegt", tabelle(["Was", "Wo"], [["Programm", "C:\\Program Files\\Ordi"], ["Daten, Einstellungen, Protokoll", "C:\\ProgramData\\Ordi"], ["Sicherungen", "C:\\OrdiSicherung"], ["Firewall-Regel „Ordi Server“", "Port 8443, nur aus dem eigenen Netz"]]))]],
  ["Server", "Hauptschlüssel aufbewahren", "Alle Patientendaten sind verschlüsselt. Diese eine Datei gehört auf einen USB-Stick und in den Safe. Ohne sie ist keine Sicherung lesbar.", () => explorer("C: › ProgramData › Ordi › daten", [["dokumente", "Dateiordner"], ["tls", "Dateiordner"], ["chairside.db", "Datenbankdatei"], ["hauptschluessel.bin", "BIN-Datei", true]])],
  ["Arbeitsplatz", "Ordner vom Stick starten", "Den Ordner „arbeitsplatz“ vom Server auf einen USB-Stick kopieren und am neuen Rechner arbeitsplatz-einrichten.cmd starten.", (weiter) => explorer("USB-Laufwerk (E:) › arbeitsplatz", [["arbeitsplatz-einrichten.cmd", "Windows-Befehlsskript", true], ["arbeitsplatz-einrichten.ps1", "PowerShell-Skript"], ["ordi-ca.crt", "Sicherheitszertifikat"], ["server.txt", "Textdokument"]], weiter)],
  ["Arbeitsplatz", "Fingerabdruck vergleichen", "Der Rechner soll nur dem echten Server vertrauen. Deshalb vergleicht man einmal diese Nummer mit der Anzeige am Server.", () => konsole(KONSOLE.arbeitsplatz())],
  ["Arbeitsplatz", "Öffnen und koppeln", "Am Desktop liegt jetzt das Symbol. Beim ersten Öffnen fragt die Software nach dem Kopplungscode, danach nie wieder.", () => h("div", { class: "desktop" }, h("button", { onclick: () => R.neuerPlatz() }, h("img", { src: "symbol.svg", alt: "", width: 52, height: 52 }), "Ordination Heidler"))],
  ["Betrieb", "Tägliche Sicherung", "Jeden Abend um 20:30 entsteht eine vollständige Kopie. Die letzten 30 bleiben. Besser ist eine andere Festplatte, das geht beim Einrichten mit dem Zusatz -Sicherung D:\\.", () => explorer("C: › OrdiSicherung", [1, 2, 3, 4, 5, 6, 7].map((n) => [ordner(n), "Dateiordner"]))],
  ["Betrieb", "Sicherung zurückspielen", "Das sollte die Ordination vor dem echten Betrieb einmal üben.", () => h("ol", {}, ["In der Aufgabenplanung „Ordi Server“ beenden.", "Aus dem gewünschten Ordner chairside.db und dokumente nach C:\\ProgramData\\Ordi\\daten kopieren.", "Auf einem neuen Rechner auch hauptschluessel.bin vom USB-Stick dorthin kopieren.", "„Ordi Server“ wieder starten."].map((t) => h("li", {}, t)))],
  ["Betrieb", "Neue Version einspielen", "Dasselbe Skript nochmals starten. Es sichert zuerst, tauscht dann das Programm und startet neu. Daten und Einstellungen bleiben.", () => konsole(KONSOLE.neu())],
  ["Betrieb", "Spracherkennung für Chairside", "Mit dem Zusatz -MitSprache kommt die Spracherkennung dazu, Ollama liefert das Sprachmodell. Beides läuft am eigenen Server. Auf einem echten Windows-Server ist das noch nicht getestet.", () => konsole(KONSOLE.sprache())],
];

// ── Stationen: [Titel, Text, Aktion] ─────────────────────────────────────
const musterId = async () => (await api("GET", "/ordi/patienten?suche=muster%20anna"))[0].id;
const akte = (reiter) => async () => { await oeffne(await musterId()); await R.wechsle(reiter); };
const verw = (bereich) => () => { zeigeBereich(bereich); return R.wechsle("verwaltung"); };
const GRUPPEN = [
  ["Server und Arbeitsplätze", null, [
    ["Server einrichten", "Vom Doppelklick bis zum laufenden Server", () => einrichtung(0)],
    ["Arbeitsplatz einrichten", "USB-Stick, Fingerabdruck, Symbol am Desktop", () => einrichtung(5)],
    ["Neuen Rechner koppeln", "Was ein Rechner beim ersten Öffnen zeigt", () => R.neuerPlatz()],
    ["Sicherung und neue Version", "Täglicher Betrieb am Server", () => einrichtung(8)],
    ["Anmelden", "Person wählen und PIN eingeben. Nach 5 falschen PINs ist sie 5 Minuten gesperrt", () => R.zurAnmeldung()]]],
  ["Empfang", "AS-B", [
    ["Kalender und Warteliste", "Termine je Raum, Terminsuche, Verschieben mit der Maus. Im Termin steht der Stand der SMS-Erinnerung", () => R.wechsle("termine")],
    ["Patient:innen suchen", "Name, Geburtsdatum oder Nummer", () => R.wechsle("suche")],
    ["Stammdaten", "Adresse, Versicherung, Recall. Allergien, Erkrankungen und Medikamente stehen dann immer links oben", akte("stammdaten")],
    ["Honorarnote und Zahlung", "Konto einer Patientin mit offener Rechnung", akte("finanz")],
    ["Offene Posten und Mahnungen", "Alles, was noch nicht bezahlt ist", () => R.wechsle("finanzverwaltung")],
    ["Tagesliste", "Leistungen des Tages, Kasse und privat", () => R.wechsle("tagesliste")],
    ["Recall-Liste", "Wer zur Kontrolle fällig ist", async () => { await R.wechsle("suche"); await recallFenster(); }]]],
  ["Behandlung", "DR-A", [
    ["Zahnschema und Kartei", "Eintragen mit Maus oder Eingabezeile, zum Beispiel „36 mo K2“", akte("zahnschema")],
    ["Altbefund", "Was schon da war, direkt am Zahn", akte("status")],
    ["Heilkostenpläne", "Zwei Varianten vergleichen, drucken, übernehmen", akte("planung")],
    ["Paro", "Taschentiefen und Blutung", akte("paro")],
    ["KFO", "Verlauf der Regulierung", akte("kfo")],
    ["Dokumente", "Röntgenbilder und Befunde ablegen", akte("dokumente")]]],
  ["Chairside", "DR-A", [
    ["Gespräch aufnehmen", "Beispielgespräch, Rückfragen, Entwurf und Freigabe mit der PIN 482916. Danach kommen die Vorschläge", async () => { const p = await musterId(), t = (await api("GET", `/ordi/termine?von=${Z.start.heute}&bis=${Z.start.heute}`)).find((x) => x.patient_id === p); await (t ? aufnahmeAusTermin(t) : R.wechsle("termine")); }],
    ["Chairside-Wörter", "Fachwörter, die die Spracherkennung kennen soll", verw("lernen")]]],
  ["Verwaltung", "ADMIN", [
    ["Ordination", "Kopf der Honorarnote, Kalenderzeiten", verw("praxis")],
    ["Leistungen und Preise", "Der ganze Katalog, alles änderbar", verw("katalog")],
    ["Personen und Rollen", "Anlegen, neue PIN, entsperren", verw("personen")],
    ["Räume", "Behandlungsräume anlegen", verw("raeume")],
    ["Arbeitsplätze", "Kopplungscode erzeugen, verlorenes Gerät sperren", verw("plaetze")],
    ["SMS-Erinnerung", "26 Stunden vor dem Termin, mit Test-SMS. In der Demo nachgestellt", verw("sms")],
    ["Umstieg von Softdent", "Listen prüfen und übernehmen", verw("import")],
    ["Chairside ein- und ausschalten", "Ein Schalter für alle Plätze", verw("chairside")],
    ["Fehler", "Was am Server oder an einem Platz schiefging, mit Code und Hilfe", verw("fehler")],
    ["Server", "Zustand, Sicherung und Protokoll", verw("system")]]],
];

let R = {}, wurzel = null;
const verlassen = () => { Z.imRundgang = false; };

async function zeige(person, aktion) {
  if (person && (!Z.token || Z.ich.kuerzel !== person)) {
    const pin = (await api("GET", "/demo/pins")).find(([k]) => k === person)[1];
    const r = await tun(() => api("POST", "/v1/anmelden/pin", { geraet_id: "G1", kuerzel: person, pin }));
    if (!r) return;
    Z.token = r.token; Z.ich = r;
  }
  verlassen();
  if (person) await R.weiter();
  await tun(aktion);
}

export function rundgang(w, rahmen) {
  wurzel = w;
  R = { ...rahmen, neuerPlatz: () => { verlassen(); Z.token = null; zeigeNeuenPlatz(wurzel, rahmen.weiter); }, zurAnmeldung: () => { verlassen(); rahmen.zurAnmeldung(); } };
  Z.imRundgang = true;
  document.title = "Rundgang · Heidler Ordination";
  wurzel.replaceChildren(h("main", { class: "rundgang" },
    h("div", { class: "rundgang-kopf" }, h("h1", {}, "Rundgang"), h("span", {}, "Ein Klick öffnet den Bereich und meldet die passende Person an."), Z.token ? h("button", { onclick: () => { verlassen(); Z.neuZeichnen(); } }, "Zurück zur Software") : h("button", { onclick: () => R.zurAnmeldung() }, "Zur Anmeldung")),
    h("div", { class: "stationen" }, GRUPPEN.map(([titel, person, liste]) => h("section", {}, h("h2", {}, titel, person && h("small", {}, ` als ${person}`)), liste.map(([t, text, aktion]) => h("button", { onclick: () => zeige(person, aktion) }, h("b", {}, t), text)))))));
}

async function einrichtung(nr) {
  Z.imRundgang = true;
  const [, titel, text, bild] = SCHRITTE[nr];
  const zu = (n) => einrichtung(n);
  const b = await bild(() => zu(nr + 1));
  const gruppen = [...new Set(SCHRITTE.map(([g]) => g))];
  wurzel.replaceChildren(h("div", { class: "demo-band" }, "Nachgestellt: So läuft es unter Windows ab. Hier wird nichts installiert.", h("button", { onclick: () => rundgang(wurzel, R) }, "Rundgang")),
    h("div", { class: "haupt" }, h("div", { class: "ansicht verwaltung" },
      h("nav", { "aria-label": "Einrichtung" }, gruppen.map((g) => [h("h3", {}, g), SCHRITTE.map(([x, t], i) => x === g && h("button", { class: i === nr ? "an" : "", onclick: () => zu(i) }, t))])),
      h("div", { class: "verw-inhalt" }, h("div", { class: "einrichtung" }, h("h1", {}, titel), h("p", {}, text), b,
        h("div", { class: "knoepfe" }, nr > 0 && h("button", { onclick: () => zu(nr - 1) }, "Zurück"), nr < SCHRITTE.length - 1 ? h("button", { class: "haupt", onclick: () => zu(nr + 1) }, "Weiter") : h("button", { class: "haupt", onclick: () => rundgang(wurzel, R) }, "Zum Rundgang")))))));
}
