-- Vorschläge aus freigegebenen Gesprächen: Befund ins Zahnschema, Heilkostenplan, Folgetermin.
-- Übernommen wird nur, was jemand anklickt. Nach der Entscheidung und spätestens nach der Löschfrist
-- für Gesprächsinhalte wird inhalt_enc geleert, die Zeile bleibt als Nachweis ohne Inhalt.
CREATE TABLE ordi_vorschlag (
  id             TEXT PRIMARY KEY,
  behandlung_id  TEXT NOT NULL REFERENCES behandlung(id),
  patient_id     TEXT NOT NULL REFERENCES patient(id),
  art            TEXT NOT NULL CHECK (art IN ('befund','plan','termin')),
  datum          TEXT NOT NULL,
  inhalt_enc     BLOB,
  status         TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','angenommen','verworfen','abgelaufen')),
  ergebnis_id    TEXT,
  erstellt_am    TEXT NOT NULL,
  entschieden_von TEXT,
  entschieden_am TEXT
);
CREATE INDEX ordi_vorschlag_offen ON ordi_vorschlag(patient_id) WHERE status = 'offen';
