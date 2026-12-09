#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
CF_ENV="${HOME}/.config/dermica/cloudflare.env"
PROJ_ENV="${HOME}/.config/dermica/project.env"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ -f "$CF_ENV" ] || fail "Falta ${CF_ENV}. Crea el token (plantilla 'Edit Cloudflare Workers') y guárdalo localmente:
  cat > ${CF_ENV} <<'EOF'
CLOUDFLARE_API_TOKEN=<tu token>
EOF
  chmod 600 ${CF_ENV}"
[ -f "$PROJ_ENV" ] || fail "Falta ${PROJ_ENV} (debe contener HF_TOKEN)."

set -a
. "$CF_ENV"
set +a
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || fail "CLOUDFLARE_API_TOKEN vacío en ${CF_ENV}."

HF_TOKEN_VALUE="$(awk -F= '/^HF_TOKEN=/{v=substr($0, index($0, "=") + 1); sub(/^"/, "", v); sub(/"$/, "", v); print v}' "$PROJ_ENV")"
[ -n "$HF_TOKEN_VALUE" ] || fail "HF_TOKEN vacío o ausente en ${PROJ_ENV}."

cd "$ROOT"
export CLOUDFLARE_API_TOKEN

printf '%s\n' '==> Subiendo secret HF_TOKEN...'
printf '%s' "$HF_TOKEN_VALUE" | npx -y wrangler@latest secret put HF_TOKEN

printf '%s\n' '==> Desplegando Worker...'
if ! DEPLOY_OUT="$(npx -y wrangler@latest deploy 2>&1)"; then
  printf '%s\n' "$DEPLOY_OUT"
  fail "wrangler deploy falló; revisa la salida anterior."
fi
printf '%s\n' "$DEPLOY_OUT"

URL="$(printf '%s\n' "$DEPLOY_OUT" | grep -oE 'https://[A-Za-z0-9.-]+\.workers\.dev' | head -n 1 || true)"
[ -n "$URL" ] || fail "No se detectó la URL *.workers.dev en la salida de wrangler; revisa el despliegue."

printf '%s\n' '==> Smoke checks...'
curl -fsS "${URL}/health" >/dev/null || fail "/health no respondió OK"
curl -fsS "${URL}/versions/latest" | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('primary', {}).get('path'), 'sin primary'
print('versions/latest OK ->', d['primary']['path'])
"
CODE="$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-1023' "${URL}/download/latest")"
[ "$CODE" = "206" ] || fail "/download/latest con Range devolvió HTTP ${CODE} (esperado 206)"

printf 'OK: Worker desplegado y verificado en %s\n' "$URL"
