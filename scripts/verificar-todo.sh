#!/usr/bin/env bash
# Ejecuta las comprobaciones declaradas para las zonas presentes y conserva un
# código global no cero si falla cualquiera. No prepara credenciales ni llama a
# Kaggle/Colab; algunas pruebas requieren dependencias instaladas previamente.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
rc=0

run() {
  # Ejecuta una comprobación nombrada, informa su resultado y acumula fallos
  # sin interrumpir las demás zonas. Recibe el nombre y el comando como argv.
  local name="$1"; shift
  echo "=== $name ==="
  if "$@"; then echo "OK  $name"; else echo "FAIL $name"; rc=1; fi
}

run "subsets-uploader: unittest" bash -c "cd '$ROOT' && python3 -m unittest discover -s datasets/subsets-catalogo/tests"
run "worker: node test" bash -c "cd '$ROOT/services/worker' && node --test tests/test_cloudflare_worker.mjs"
run "worker: SQLite migration/SQL" python3 "$ROOT/services/worker/scripts/verify_d1_migration.py"
run "android: gradle test" bash -c "cd '$ROOT/apps/mobile-android' && ./gradlew test --console=plain -q"

if [ -f "$ROOT/apps/mobile-react-native/package.json" ]; then
  run "mobile-react-native: npm test + tsc" bash -c "cd '$ROOT/apps/mobile-react-native' && npm test && npx tsc --noEmit"
fi

if [ -d "$ROOT/ml/tests" ]; then
  CONDA_BIN="$(command -v conda || true)"
  if [ -z "$CONDA_BIN" ] && [ -x "$HOME/miniconda3/bin/conda" ]; then CONDA_BIN="$HOME/miniconda3/bin/conda"; fi
  if [ -n "$CONDA_BIN" ]; then
    run "ml: pytest (conda dermica-ml)" "$CONDA_BIN" run -n dermica-ml python -m pytest -q "$ROOT/ml/tests"
  elif python3 -c 'import pytest' >/dev/null 2>&1; then
    run "ml: pytest" bash -c "cd '$ROOT/ml' && python3 -m pytest -q tests"
  else
    run "ml: unittest fallback (pytest unavailable)" bash -c "cd '$ROOT/ml' && python3 -m unittest discover -s tests"
  fi
fi

exit "$rc"
