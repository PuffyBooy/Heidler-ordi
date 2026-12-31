-- Fehler-Tracking. Gleiche Fehler stehen in einer Zeile mit Zähler, dazu die letzten Vorfälle.
-- Nie enthalten: Fehlermeldungen, Eingaben, Adressen mit IDs, Patienten- oder Benutzerdaten.
CREATE TABLE ordi_fehler (
  id           TEXT PRIMARY KEY,
  schluessel   TEXT NOT NULL,
  quelle       TEXT NOT NULL CHECK (quelle IN ('server','hintergrund','oberflaeche')),
  typ          TEXT NOT NULL DEFAULT '',
  aufruf       TEXT NOT NULL DEFAULT '',
  ort          TEXT NOT NULL DEFAULT '',
  spur         TEXT NOT NULL DEFAULT '[]',
  version      TEXT NOT NULL,
  anzahl       INTEGER NOT NULL,
  zuerst       TEXT NOT NULL,
  zuletzt      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','erledigt')),
  wieder       INTEGER NOT NULL DEFAULT 0,
  erledigt_am  TEXT
);
CREATE INDEX ordi_fehler_zuletzt ON ordi_fehler(zuletzt);
CREATE TABLE ordi_fehler_vorfall (
  vorfall      TEXT PRIMARY KEY,
  fehler_id    TEXT NOT NULL REFERENCES ordi_fehler(id) ON DELETE CASCADE,
  zeitpunkt    TEXT NOT NULL,
  geraet_id    TEXT
);
CREATE INDEX ordi_fehler_vorfall_fehler ON ordi_fehler_vorfall(fehler_id, zeitpunkt);
