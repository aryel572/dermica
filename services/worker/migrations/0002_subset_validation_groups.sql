-- Map the legacy global subset IDs to their current study arms. Unknown IDs
-- remain LEGACY and are guarded by the Worker fallback query.
ALTER TABLE subset_validations RENAME TO subset_validations_v1;

CREATE TABLE subset_validations (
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

INSERT INTO subset_validations (
  group_name, subset_id, tp, tn, fp, fn, ta, nfs, peo, validated_at,
  app_version, consent_version
)
SELECT
  CASE
    WHEN subset_id GLOB 'subset_[0-9][0-9][0-9]'
         AND CAST(substr(subset_id, 8) AS INTEGER) BETWEEN 1 AND 30 THEN 'EXPERIMENTAL'
    WHEN subset_id GLOB 'subset_[0-9][0-9][0-9]'
         AND CAST(substr(subset_id, 8) AS INTEGER) BETWEEN 31 AND 60 THEN 'CONTROL'
    ELSE 'LEGACY'
  END,
  subset_id, tp, tn, fp, fn, ta, nfs, peo, validated_at, app_version, consent_version
FROM subset_validations_v1;

CREATE TABLE dermica_migration_assertion (
  row_count_matches INTEGER NOT NULL CHECK (row_count_matches = 1)
);
INSERT INTO dermica_migration_assertion
SELECT CASE
  WHEN (SELECT COUNT(*) FROM subset_validations_v1) =
       (SELECT COUNT(*) FROM subset_validations) THEN 1
  ELSE 0
END;
DROP TABLE dermica_migration_assertion;

DROP TABLE subset_validations_v1;

INSERT INTO schema_versions (component, version, applied_at)
VALUES ('subset_validations', 2, datetime('now'))
ON CONFLICT(component) DO UPDATE SET
  version = excluded.version,
  applied_at = excluded.applied_at;
