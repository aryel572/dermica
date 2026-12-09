#!/usr/bin/env python3
"""Verifica localmente los esquemas D1 y las consultas literales del Worker."""
import re
import sqlite3
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WORKER_SQL = (ROOT / "src/index.js").read_text(encoding="utf-8")


def worker_query(name):
    match = re.search(rf'^const {re.escape(name)} = "([^"]+)";$', WORKER_SQL, re.MULTILINE)
    if not match:
        raise AssertionError(f"Worker SQL constant not found: {name}")
    return match.group(1)


SQL_SUBSET_ROW = worker_query("SQL_SUBSET_ROW")
SQL_SUBSET_ROWS = worker_query("SQL_SUBSET_ROWS")
SQL_SUBSET_INSERT = worker_query("SQL_SUBSET_INSERT")


def connect():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    return db


def apply_migration(db, path):
    """Emulates Wrangler's applied-migration ledger; an applied file is a no-op."""
    db.execute("CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY)")
    name = path.name
    if db.execute("SELECT 1 FROM d1_migrations WHERE name = ?", (name,)).fetchone():
        return False
    script = path.read_text(encoding="utf-8")
    escaped_name = name.replace("'", "''")
    try:
        db.executescript(
            "BEGIN IMMEDIATE;\n" + script +
            f"\nINSERT INTO d1_migrations(name) VALUES ('{escaped_name}');\nCOMMIT;"
        )
    except Exception:
        db.rollback()
        raise
    return True


def exercise_worker_queries(db):
    row = db.execute(SQL_SUBSET_ROW, ("subset_999", "EXPERIMENTAL", "EXPERIMENTAL")).fetchone()
    assert row and row["group_name"] == "LEGACY", "legacy fallback query must return LEGACY rows"
    row = db.execute(SQL_SUBSET_ROW, ("subset_001", "EXPERIMENTAL", "EXPERIMENTAL")).fetchone()
    assert row and row["group_name"] == "EXPERIMENTAL", "exact group row must be found"
    db.execute(
        "INSERT INTO subset_validations (group_name,subset_id,tp,tn,fp,fn,ta,nfs,peo,validated_at) VALUES ('LEGACY','subset_001',0,0,0,0,0,0,0,'old')"
    )
    fallback = db.execute(SQL_SUBSET_ROW, ("subset_001", "CONTROL", "CONTROL")).fetchone()
    assert fallback and fallback["group_name"] == "LEGACY", "LEGACY fallback must protect IDs without a matching group row"
    preferred = db.execute(SQL_SUBSET_ROW, ("subset_001", "EXPERIMENTAL", "EXPERIMENTAL")).fetchone()
    assert preferred and preferred["group_name"] == "EXPERIMENTAL", "exact group match must take precedence over LEGACY"
    all_rows = db.execute(SQL_SUBSET_ROWS).fetchall()
    assert len(all_rows) >= 3, "catalog query must return every migrated validation"

    db.execute(SQL_SUBSET_INSERT, (
        "CONTROL", "subset_060", 2, 3, 4, 5, 55.0, 4, 71.0,
        "2026-12-09T00:00:00Z", "test", "consent-v1",
    ))
    inserted = db.execute(SQL_SUBSET_ROW, ("subset_060", "CONTROL", "CONTROL")).fetchone()
    assert inserted and inserted["group_name"] == "CONTROL" and inserted["tp"] == 2


def main():
    migrations = sorted((ROOT / "migrations").glob("*.sql"))
    assert [path.name for path in migrations] == ["0001_initial.sql", "0002_subset_validation_groups.sql"]

    # Fresh install via the versioned migration directory.
    fresh = connect()
    for path in migrations:
        assert apply_migration(fresh, path)
    assert fresh.execute("SELECT version FROM schema_versions WHERE component='subset_validations'").fetchone()[0] == 2
    assert not apply_migration(fresh, migrations[0]), "Wrangler-style rerun must be a no-op"
    fresh.close()

    # Upgrade of the legacy single-key table with known and unknown IDs.
    upgraded = connect()
    assert apply_migration(upgraded, migrations[0])
    legacy_rows = [
        ("subset_001", 1, 2, 3, 4, 55.0, 3, 80.0, "2025-01-01", "1.0", "v1"),
        ("subset_031", 5, 6, 7, 8, 50.0, 7, 60.0, "2025-01-02", "1.0", "v1"),
        ("subset_999", 9, 0, 1, 2, 75.0, 1, 20.0, "2025-01-03", "1.0", "v1"),
    ]
    upgraded.executemany(
        "INSERT INTO subset_validations (subset_id,tp,tn,fp,fn,ta,nfs,peo,validated_at,app_version,consent_version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        legacy_rows,
    )
    assert apply_migration(upgraded, migrations[1])
    assigned = dict(upgraded.execute("SELECT subset_id, group_name FROM subset_validations").fetchall())
    assert assigned == {"subset_001": "EXPERIMENTAL", "subset_031": "CONTROL", "subset_999": "LEGACY"}
    assert upgraded.execute("SELECT COUNT(*) FROM subset_validations").fetchone()[0] == len(legacy_rows)
    assert upgraded.execute("SELECT version FROM schema_versions WHERE component='subset_validations'").fetchone()[0] == 2
    assert not apply_migration(upgraded, migrations[1]), "second migration run must not duplicate or alter rows"
    assert upgraded.execute("SELECT COUNT(*) FROM subset_validations").fetchone()[0] == len(legacy_rows)
    exercise_worker_queries(upgraded)
    upgraded.close()

    # Also exercise the schema files used for a fresh manual D1 setup.
    canonical = connect()
    canonical.executescript((ROOT / "schema/survey.sql").read_text(encoding="utf-8"))
    canonical.executescript((ROOT / "schema_subsets.sql").read_text(encoding="utf-8"))
    canonical.execute(SQL_SUBSET_INSERT, (
        "EXPERIMENTAL", "subset_001", 1, 2, 3, 4, 55.0, 3, 80.0,
        "2026-12-09T00:00:00Z", None, None,
    ))
    assert canonical.execute(SQL_SUBSET_ROW, ("subset_001", "EXPERIMENTAL", "EXPERIMENTAL")).fetchone()
    assert len(canonical.execute(SQL_SUBSET_ROWS).fetchall()) == 1
    canonical.close()
    print("D1 SQLite verification passed: fresh schema, legacy backfill, no-op rerun and exact Worker queries.")


if __name__ == "__main__":
    main()
