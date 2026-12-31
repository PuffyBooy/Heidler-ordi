-- Tabellen der Ordinationssoftware. Sie liegen in derselben SQLite-Datei wie Chairside (eine Sicherung,
-- eine Anmeldung, ein Audit-Protokoll) und beginnen alle mit ordi_.
-- Spalten mit _enc sind verschlüsselt (AES-256-GCM, Stammdatenschlüssel, siehe chairside/krypto.py).
-- Beträge sind immer ganze Cent.

CREATE TABLE ordi_einstellung (
  schluessel TEXT PRIMARY KEY,
  wert       TEXT NOT NULL
);

CREATE TABLE ordi_patient (
  patient_id   TEXT PRIMARY KEY REFERENCES patient(id),
  nr           INTEGER NOT NULL UNIQUE,
  daten_enc    BLOB NOT NULL,
  stand        INTEGER NOT NULL DEFAULT 1,
  archiviert   INTEGER NOT NULL DEFAULT 0,
  geaendert_am TEXT NOT NULL
);

CREATE TABLE ordi_leistung (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  leiste      TEXT NOT NULL DEFAULT 'keine' CHECK (leiste IN ('oben','unten','raster','keine')),
  gruppe      TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  farbe       TEXT NOT NULL DEFAULT '',
  symbol      TEXT NOT NULL DEFAULT '',
  zahn        INTEGER NOT NULL DEFAULT 0,
  flaechen    INTEGER NOT NULL DEFAULT 0,
  abrechnung  TEXT NOT NULL DEFAULT 'P' CHECK (abrechnung IN ('K','P')),
  preis_cent  INTEGER NOT NULL DEFAULT 0 CHECK (preis_cent >= 0),
  chairside   TEXT NOT NULL DEFAULT '',
  aktiv       INTEGER NOT NULL DEFAULT 1
);

-- Eine Zeile wird nie gelöscht oder überschrieben: Korrektur = neue Zeile + ersetzt_durch, Löschen = storniert_am.
CREATE TABLE ordi_kartei (
  id            TEXT PRIMARY KEY,
  patient_id    TEXT NOT NULL REFERENCES patient(id),
  datum         TEXT NOT NULL,
  art           TEXT NOT NULL CHECK (art IN ('leistung','text','status','planrot','plangelb')),
  abrechnung    TEXT CHECK (abrechnung IN ('K','P')),
  betrag_cent   INTEGER NOT NULL DEFAULT 0,
  inhalt_enc    BLOB NOT NULL,
  behandler_id  TEXT REFERENCES benutzer(id),
  quelle        TEXT NOT NULL DEFAULT 'manuell' CHECK (quelle IN ('manuell','plan','chairside','import')),
  behandlung_id TEXT REFERENCES behandlung(id),
  rechnung_id   TEXT REFERENCES ordi_rechnung(id),
  erstellt_von  TEXT NOT NULL,
  erstellt_am   TEXT NOT NULL,
  ersetzt_durch TEXT,
  storniert_von TEXT,
  storniert_am  TEXT
);
CREATE INDEX ordi_kartei_patient ON ordi_kartei(patient_id, datum);
CREATE INDEX ordi_kartei_datum ON ordi_kartei(datum);
CREATE INDEX ordi_kartei_behandlung ON ordi_kartei(behandlung_id);

CREATE TABLE ordi_plan (
  id           TEXT PRIMARY KEY,
  patient_id   TEXT NOT NULL REFERENCES patient(id),
  nr           INTEGER NOT NULL,
  datum        TEXT NOT NULL,
  name_enc     BLOB NOT NULL,
  status       TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','angenommen','abgelehnt','erledigt')),
  erstellt_von TEXT NOT NULL,
  erstellt_am  TEXT NOT NULL,
  geloescht_am TEXT,
  UNIQUE (patient_id, nr)
);

CREATE TABLE ordi_plan_position (
  id           TEXT PRIMARY KEY,
  plan_id      TEXT NOT NULL REFERENCES ordi_plan(id),
  inhalt_enc   BLOB NOT NULL,
  betrag_cent  INTEGER NOT NULL DEFAULT 0,
  kartei_id    TEXT REFERENCES ordi_kartei(id),
  erstellt_am  TEXT NOT NULL,
  geloescht_am TEXT
);
CREATE INDEX ordi_plan_position_plan ON ordi_plan_position(plan_id);

-- Honorarnoten: fortlaufend pro Jahr, unveränderlich. Storno = eigene Zeile mit negativem Betrag.
CREATE TABLE ordi_rechnung (
  id           TEXT PRIMARY KEY,
  jahr         INTEGER NOT NULL,
  lfd          INTEGER NOT NULL,
  patient_id   TEXT NOT NULL REFERENCES patient(id),
  datum        TEXT NOT NULL,
  faellig_am   TEXT NOT NULL,
  betrag_cent  INTEGER NOT NULL,
  inhalt_enc   BLOB NOT NULL,
  storno_zu    TEXT UNIQUE REFERENCES ordi_rechnung(id),
  mahnstufe    INTEGER NOT NULL DEFAULT 0,
  gemahnt_am   TEXT,
  erstellt_von TEXT NOT NULL,
  erstellt_am  TEXT NOT NULL,
  UNIQUE (jahr, lfd)
);
CREATE INDEX ordi_rechnung_patient ON ordi_rechnung(patient_id);
CREATE TRIGGER ordi_rechnung_fest BEFORE UPDATE OF jahr, lfd, patient_id, datum, betrag_cent, inhalt_enc, storno_zu ON ordi_rechnung BEGIN SELECT RAISE(ABORT,'Honorarnoten sind unveränderlich'); END;
CREATE TRIGGER ordi_rechnung_bleibt BEFORE DELETE ON ordi_rechnung BEGIN SELECT RAISE(ABORT,'Honorarnoten sind unveränderlich'); END;

CREATE TABLE ordi_zahlung (
  id            TEXT PRIMARY KEY,
  patient_id    TEXT NOT NULL REFERENCES patient(id),
  rechnung_id   TEXT REFERENCES ordi_rechnung(id),
  datum         TEXT NOT NULL,
  art           TEXT NOT NULL CHECK (art IN ('bar','bankomat','kreditkarte','ueberweisung')),
  betrag_cent   INTEGER NOT NULL CHECK (betrag_cent != 0),
  erstellt_von  TEXT NOT NULL,
  erstellt_am   TEXT NOT NULL,
  storniert_von TEXT,
  storniert_am  TEXT
);
CREATE INDEX ordi_zahlung_patient ON ordi_zahlung(patient_id);

CREATE TABLE ordi_terminart (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  farbe     TEXT NOT NULL,
  dauer_min INTEGER NOT NULL,
  sort      INTEGER NOT NULL DEFAULT 0,
  aktiv     INTEGER NOT NULL DEFAULT 1
);

-- Ergänzung zur Chairside-Tabelle termin: Terminart, Notiz und Warteliste
CREATE TABLE ordi_termin (
  termin_id     TEXT PRIMARY KEY REFERENCES termin(id),
  art_id        TEXT REFERENCES ordi_terminart(id),
  notiz_enc     BLOB,
  stand         TEXT NOT NULL DEFAULT 'geplant'
                CHECK (stand IN ('geplant','wartet','behandlung','fertig','nicht_erschienen')),
  angekommen_am TEXT
);

CREATE TABLE ordi_paro (
  id           TEXT PRIMARY KEY,
  patient_id   TEXT NOT NULL REFERENCES patient(id),
  datum        TEXT NOT NULL,
  inhalt_enc   BLOB NOT NULL,
  erstellt_von TEXT NOT NULL,
  erstellt_am  TEXT NOT NULL,
  UNIQUE (patient_id, datum)
);

CREATE TABLE ordi_dokument (
  id           TEXT PRIMARY KEY,
  patient_id   TEXT NOT NULL REFERENCES patient(id),
  datum        TEXT NOT NULL,
  name_enc     BLOB NOT NULL,
  kategorie    TEXT NOT NULL,
  typ          TEXT NOT NULL,
  groesse      INTEGER NOT NULL,
  erstellt_von TEXT NOT NULL,
  erstellt_am  TEXT NOT NULL,
  geloescht_am TEXT
);
CREATE INDEX ordi_dokument_patient ON ordi_dokument(patient_id);

INSERT INTO ordi_terminart VALUES ('kontrolle','Kontrolle','#9fd3a4',30,1,1);
INSERT INTO ordi_terminart VALUES ('behandlung','Behandlung','#9cc3ee',30,2,1);
INSERT INTO ordi_terminart VALUES ('mundhygiene','Mundhygiene','#f0b7d8',60,3,1);
INSERT INTO ordi_terminart VALUES ('chirurgie','Chirurgie','#f2a59d',60,4,1);
INSERT INTO ordi_terminart VALUES ('prothetik','Prothetik','#f5cf95',45,5,1);
INSERT INTO ordi_terminart VALUES ('schmerz','Schmerzen','#f07a70',15,6,1);
INSERT INTO ordi_terminart VALUES ('besprechung','Besprechung','#cfc3ee',30,7,1);
INSERT INTO ordi_terminart VALUES ('sperre','Gesperrt / Pause','#c9ced3',30,8,1);
