-- Terminerinnerung per SMS (ordi/sms.py). Je Termin, Beginn und Person höchstens eine Zeile, die Zeile verhindert
-- damit auch doppelte SMS. Weder Text noch Nummer werden aufgehoben, nur bei einer Test-SMS die Nummer bis zum Versand.
CREATE TABLE ordi_sms (
  id                TEXT PRIMARY KEY,
  termin_id         TEXT REFERENCES termin(id),
  patient_id        TEXT REFERENCES patient(id),
  beginn            TEXT,
  faellig_am        TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'geplant'
                    CHECK (status IN ('geplant','sendet','gesendet','fehler','unklar','verpasst')),
  versuche          INTEGER NOT NULL DEFAULT 0,
  naechster_versuch TEXT,
  fehler            TEXT,
  dienst_code       INTEGER,
  nummer_enc        BLOB,
  erstellt_am       TEXT NOT NULL,
  gesendet_am       TEXT,
  UNIQUE (termin_id, beginn, patient_id)
);
CREATE INDEX ordi_sms_offen ON ordi_sms(status, faellig_am);

-- Zugangsdaten zu fremden Diensten, verschlüsselt. Bewusst nicht in ordi_einstellung: die sieht jeder Arbeitsplatz.
CREATE TABLE ordi_zugang (
  dienst      TEXT PRIMARY KEY,
  wert_enc    BLOB NOT NULL,
  geaendert_am TEXT NOT NULL
);
