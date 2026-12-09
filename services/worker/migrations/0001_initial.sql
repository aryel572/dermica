CREATE TABLE IF NOT EXISTS survey_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  respondent_name TEXT,
  anonymous INTEGER NOT NULL CHECK (anonymous IN (0, 1)),
  q1 INTEGER NOT NULL CHECK (q1 BETWEEN 1 AND 5),
  q2 INTEGER NOT NULL CHECK (q2 BETWEEN 1 AND 5),
  q3 INTEGER NOT NULL CHECK (q3 BETWEEN 1 AND 5),
  q4 INTEGER NOT NULL CHECK (q4 BETWEEN 1 AND 5),
  q5 INTEGER NOT NULL CHECK (q5 BETWEEN 1 AND 5),
  q6 INTEGER NOT NULL CHECK (q6 BETWEEN 1 AND 5),
  q7 INTEGER NOT NULL CHECK (q7 BETWEEN 1 AND 5),
  q8 INTEGER NOT NULL CHECK (q8 BETWEEN 1 AND 5),
  q9 INTEGER NOT NULL CHECK (q9 BETWEEN 1 AND 5),
  q10 INTEGER NOT NULL CHECK (q10 BETWEEN 1 AND 5),
  trigger_type TEXT NOT NULL DEFAULT 'unknown',
  app_version TEXT,
  consent_version TEXT,
  CHECK (
    (anonymous = 1 AND respondent_name IS NULL)
    OR (anonymous = 0 AND respondent_name IS NOT NULL AND trim(respondent_name) <> '')
  )
);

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

CREATE TABLE IF NOT EXISTS schema_versions (
  component TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
