CREATE TABLE IF NOT EXISTS subset_validations (
  group_name TEXT NOT NULL CHECK (group_name IN ('EXPERIMENTAL', 'CONTROL', 'LEGACY')),
  subset_id TEXT NOT NULL,
  tp INTEGER NOT NULL,
  tn INTEGER NOT NULL,
  fp INTEGER NOT NULL,
  fn INTEGER NOT NULL,
  ta REAL NOT NULL,
  nfs INTEGER NOT NULL,
  peo REAL NOT NULL,
  validated_at TEXT NOT NULL,
  app_version TEXT,
  consent_version TEXT,
  PRIMARY KEY (group_name, subset_id)
);

CREATE TABLE IF NOT EXISTS schema_versions (
  component TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO schema_versions (component, version)
VALUES ('subset_validations', 2)
ON CONFLICT(component) DO UPDATE SET version = excluded.version;
