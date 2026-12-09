#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/dermica"
CF_ENV="${CONFIG_DIR}/cloudflare.env"
PROJ_ENV="${CONFIG_DIR}/project.env"
BACKUP_DIR="${CONFIG_DIR}/backups"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_PATH="${BACKUP_DIR}/dermica-survey-${STAMP}.sql"
DEPLOYMENT_RECORD="${BACKUP_DIR}/dermica-models-deployments-before-${STAMP}.txt"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ -f "$CF_ENV" ] || fail "Falta ${CF_ENV}; configura CLOUDFLARE_API_TOKEN localmente y protege el archivo con chmod 600."
[ -f "$PROJ_ENV" ] || fail "Falta ${PROJ_ENV} (debe contener HF_TOKEN)."

set -a
. "$CF_ENV"
set +a
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || fail "CLOUDFLARE_API_TOKEN vacío en ${CF_ENV}."

HF_TOKEN_VALUE="$(awk -F= '/^HF_TOKEN=/{v=substr($0, index($0, "=") + 1); sub(/^"/, "", v); sub(/"$/, "", v); print v}' "$PROJ_ENV")"
[ -n "$HF_TOKEN_VALUE" ] || fail "HF_TOKEN vacío o ausente en ${PROJ_ENV}."

cd "$ROOT"
export CLOUDFLARE_API_TOKEN
mkdir -p "$BACKUP_DIR"
chmod 700 "$CONFIG_DIR" "$BACKUP_DIR"

printf '%s\n' '==> Estado de migraciones D1...'
npx -y wrangler@latest d1 migrations list dermica-survey --remote

printf '%s\n' '==> Exportando respaldo privado D1...'
if ! npx -y wrangler@latest d1 export dermica-survey --remote --output="$BACKUP_PATH"; then
  rm -f "$BACKUP_PATH"
  fail "No se pudo exportar D1; se detuvo el despliegue antes de migrar."
fi
[ -s "$BACKUP_PATH" ] || fail "El respaldo D1 está vacío; se detuvo el despliegue."
chmod 600 "$BACKUP_PATH"

printf '%s\n' '==> Aplicando migraciones D1 pendientes...'
npx -y wrangler@latest d1 migrations apply dermica-survey --remote

if npx -y wrangler@latest deployments list >"$DEPLOYMENT_RECORD" 2>&1; then
  chmod 600 "$DEPLOYMENT_RECORD"
  printf 'Versiones previas guardadas en %s\n' "$DEPLOYMENT_RECORD"
else
  rm -f "$DEPLOYMENT_RECORD"
  printf '%s\n' 'AVISO: no se pudo guardar el inventario previo de versiones; anota el ID de rollback antes de continuar.' >&2
fi

printf '%s\n' '==> Subiendo secret HF_TOKEN...'
printf '%s' "$HF_TOKEN_VALUE" | npx -y wrangler@latest secret put HF_TOKEN

printf '%s\n' '==> Desplegando Worker...'
if ! DEPLOY_OUT="$(npx -y wrangler@latest deploy 2>&1)"; then
  printf '%s\n' "$DEPLOY_OUT"
  fail "wrangler deploy falló; respaldo disponible en ${BACKUP_PATH}."
fi
printf '%s\n' "$DEPLOY_OUT"

URL="$(printf '%s\n' "$DEPLOY_OUT" | grep -oE 'https://[A-Za-z0-9.-]+\.workers\.dev' | head -n 1 || true)"
[ -n "$URL" ] || fail "No se detectó la URL *.workers.dev en la salida de wrangler; revisa el despliegue. Respaldo: ${BACKUP_PATH}"

printf '%s\n' '==> Smoke checks...'
curl -fsS "${URL}/health" >/dev/null || fail "/health no respondió OK"
curl -fsS "${URL}/versions/latest" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert d.get("primary", {}).get("path"), "sin primary"
print("versions/latest OK ->", d["primary"]["path"])
'
CODE="$(curl -L -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-1023' "${URL}/mobile/models/latest/download")"
[ "$CODE" = "206" ] || fail "/mobile/models/latest/download con Range devolvió HTTP ${CODE} (esperado 206)"

for GROUP in EXPERIMENTAL CONTROL; do
  curl -fsS "${URL}/subsets/${GROUP}" | GROUP="$GROUP" python3 -c '
import json, os, sys
items = json.load(sys.stdin)
assert isinstance(items, list), "el catálogo no devolvió una lista"
expected = os.environ["GROUP"]
assert all(item.get("group") == expected for item in items), "el catálogo contiene un grupo incorrecto"
print(expected + " catalog OK ->", len(items), "subsets")
'
done
INVALID_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${URL}/subsets/INVALID")"
[ "$INVALID_CODE" = "400" ] || fail "/subsets/INVALID devolvió HTTP ${INVALID_CODE} (esperado 400)"

printf 'OK: Worker desplegado y verificado en %s; respaldo privado: %s\n' "$URL" "$BACKUP_PATH"
