CREATE TABLE IF NOT EXISTS subset_validations (
  subset_id TEXT PRIMARY KEY,
  tp INTEGER NOT NULL,
  tn INTEGER NOT NULL,
  fp INTEGER NOT NULL,
  fn INTEGER NOT NULL,
  ta REAL NOT NULL,
  nfs INTEGER NOT NULL,
  peo REAL NOT NULL,
  validated_at TEXT NOT NULL,
  app_version TEXT,
  consent_version TEXT
);
