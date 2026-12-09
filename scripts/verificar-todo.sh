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

run "react-native: jest" bash -c "cd '$ROOT/apps/mobile-react-native' && npm test -- --silent"
run "react-native: tsc" bash -c "cd '$ROOT/apps/mobile-react-native' && npx tsc --noEmit"
run "worker: node test" bash -c "cd '$ROOT/services/worker' && node --test tests/test_cloudflare_worker.mjs"
run "api-espejo: unittest" bash -c "cd '$ROOT/services/api-espejo' && python3 -m unittest discover -s tests"
run "android: gradle test" bash -c "cd '$ROOT/apps/mobile-android' && ./gradlew test --console=plain -q"

if [ -d "$ROOT/ml/tests" ]; then
  run "ml: pytest" bash -c "cd '$ROOT/ml' && python3 -m pytest -q tests 2>/dev/null || python3 -m unittest discover -s tests"
fi

exit "$rc"
