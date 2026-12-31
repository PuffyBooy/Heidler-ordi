-- Übernahme aus Softdent: Welche Zeile wurde schon übernommen, und wozu gehört sie?
-- `schluessel` und `pruef` sind HMACs mit einem verschlüsselt abgelegten Salz, also ohne Patientendaten.
-- `stand` zeigt, ob der Eintrag seither hier geändert wurde. Dann überschreibt ihn eine spätere Übernahme nicht.
CREATE TABLE ordi_import (
  schluessel TEXT PRIMARY KEY,
  art        TEXT NOT NULL CHECK (art IN ('leistung','patient','kartei','termin','dokument')),
  ziel_id    TEXT NOT NULL,
  pruef      TEXT NOT NULL DEFAULT '',
  stand      TEXT NOT NULL DEFAULT '',
  am         TEXT NOT NULL
);
CREATE INDEX ordi_import_ziel ON ordi_import(art, ziel_id);

CREATE TABLE ordi_import_salz (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  salz_enc BLOB NOT NULL
);
