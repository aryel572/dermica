#!/usr/bin/env bash
# Este asistente instala dependencias de las zonas seleccionadas y muestra las
# acciones potencialmente ejecutadas. Las opciones controlan ML, React Native,
# Android, Worker y API espejo; sin selección explícita se eligen todas. El modo
# de simulación evita ejecutar comandos de instalación, pero el bloque final
# de credenciales conserva instrucciones y detección de archivo existente.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DRY_RUN=0
DO_ML=0; DO_RN=0; DO_ANDROID=0; DO_WORKER=0; DO_ESPEJO=0; ML_LOCAL=0

for arg in "$@"; do
  case "$arg" in
    --ml) DO_ML=1 ;;
    --ml-local) DO_ML=1; ML_LOCAL=1 ;;
    --rn) DO_RN=1 ;;
    --android) DO_ANDROID=1 ;;
    --worker) DO_WORKER=1 ;;
    --espejo) DO_ESPEJO=1 ;;
    --all) DO_ML=1; DO_RN=1; DO_ANDROID=1; DO_WORKER=1; DO_ESPEJO=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '1,20p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
if [ "$DO_ML$DO_RN$DO_ANDROID$DO_WORKER$DO_ESPEJO" = "00000" ]; then
  DO_ML=1; DO_RN=1; DO_ANDROID=1; DO_WORKER=1; DO_ESPEJO=1
fi

run() {
  # Centraliza la ejecución para que --dry-run solo describa la orden y no la
  # invoque; en modo normal muestra argumentos y propaga el código de salida.
  if [ "$DRY_RUN" = "1" ]; then echo "would run: $*"; else echo "+ $*"; "$@"; fi
}

section() {
  # Separa visualmente los grupos de comprobación/instalación sin cambiar estado.
  echo
  echo "=== $1 ==="
}

check_cmd() {
  # Informa la ruta resuelta de una herramienta o su ausencia; no instala nada.
  if command -v "$1" >/dev/null 2>&1; then echo "ok: $1 -> $(command -v "$1")"
  else echo "MISSING: $1 (see README prerequisites)"; fi
}

section "Prerequisites"
check_cmd git
check_cmd node
check_cmd java
if command -v conda >/dev/null 2>&1; then echo "ok: conda -> $(command -v conda)"
elif [ -x "$HOME/miniconda3/bin/conda" ]; then echo "ok: conda -> $HOME/miniconda3/bin/conda"
else echo "MISSING: conda (install Miniconda: https://www.anaconda.com/download)"; fi
[ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ] && echo "ok: ANDROID_HOME=$ANDROID_HOME" || echo "MISSING: ANDROID_HOME/ANDROID_SDK_ROOT (needed for Android builds)"

if [ "$DO_ML" = "1" ]; then
  section "ML (Miniconda env dermica-ml)"
  CONDA="$(command -v conda || echo "$HOME/miniconda3/bin/conda")"
  if [ -x "$CONDA" ]; then
    run "$CONDA" tos accept --override-channels --channel https://repo.anaconda.com/pkgs/main
    run "$CONDA" tos accept --override-channels --channel https://repo.anaconda.com/pkgs/r
    if [ "$ML_LOCAL" = "1" ]; then
      if [ "$DRY_RUN" = "0" ] && [ -x "$ROOT/ml/.conda-env/bin/python" ]; then
        echo "project-local env already exists at ml/.conda-env (skipped)"
      else
        run "$CONDA" env create -p "$ROOT/ml/.conda-env" -f "$ROOT/ml/environment.yml"
      fi
      echo "activate with: conda activate $ROOT/ml/.conda-env"
    elif [ "$DRY_RUN" = "0" ] && "$CONDA" env list 2>/dev/null | grep -q '^dermica-ml '; then
      echo "env dermica-ml already exists (skipped)"
    else
      run "$CONDA" env create -f "$ROOT/ml/environment.yml"
    fi
    [ "$ML_LOCAL" = "1" ] || echo "activate with: conda activate dermica-ml"
  else
    echo "skipped: conda not found. Install Miniconda first, then re-run --ml."
  fi
fi

if [ "$DO_RN" = "1" ]; then
  section "React Native (apps/mobile-react-native)"
  run bash -c "cd '$ROOT/apps/mobile-react-native' && npm ci"
fi

if [ "$DO_ANDROID" = "1" ]; then
  section "Android Kotlin (apps/mobile-android)"
  run bash -c "cd '$ROOT/apps/mobile-android' && chmod +x gradlew && ./gradlew test --console=plain -q"
fi

if [ "$DO_WORKER" = "1" ]; then
  section "Worker (services/worker)"
  run bash -c "cd '$ROOT/services/worker' && npm install --no-audit --no-fund"
fi

if [ "$DO_ESPEJO" = "1" ]; then
  section "FastAPI mirror (services/api-espejo)"
  run bash -c "cd '$ROOT/services/api-espejo' && python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt"
fi

section "Credentials checklist (manual, never commit secrets)"
ENV_FILE="$HOME/.config/dermica/project.env"
if [ -f "$ENV_FILE" ]; then
  echo "credentials file already exists (not overwritten): $ENV_FILE"
elif [ "$DRY_RUN" = "1" ]; then
  echo "would create: $ENV_FILE (from .env.example, chmod 600)"
else
  mkdir -p "$(dirname "$ENV_FILE")"
  cp "$ROOT/.env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "created: $ENV_FILE (from .env.example, chmod 600) — fill in your credentials there"
fi
cat <<'EOF'
1. Edit ~/.config/dermica/project.env and fill in HF_TOKEN / Kaggle values.
   Load it in your shell with: set -a; source ~/.config/dermica/project.env; set +a
   GitHub: use GH_TOKEN only in this shell for this repo (never
   `gh auth login --with-token` for a broad temporary token, and never put
   the token in a remote URL). Unset/revoke it after uploading.
2. Kaggle:   conda activate dermica-ml && kaggle auth login
             (or any kaggle CLI on PATH; OAuth login as shown in README)
3. Wrangler: cd services/worker && npx wrangler login
             npx wrangler secret put HF_TOKEN
             npx wrangler d1 execute dermica-survey --remote --file schema_subsets.sql
4. Mobile server URL (only if you deploy your own Worker):
   - RN:     apps/mobile-react-native/src/config/server.ts  (SERVER_BASE_URL)
   - Kotlin: apps/mobile-android/.../NativeEngine.kt         (SERVER constant)
EOF

section "Done"
echo "Verify everything with: bash scripts/verificar-todo.sh"
