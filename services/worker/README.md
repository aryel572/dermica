# Cloudflare Worker

El Worker expone estado de salud, catálogo/versiones y descargas del modelo móvil; además sirve el catálogo de subconjuntos y recibe encuestas SUS y validaciones profesionales. El código filtra los archivos móviles bajo un prefijo Hugging Face, permite únicamente las extensiones configuradas, transmite descargas en streaming y restringe los métodos de escritura a rutas explícitas.

## Configuración

Los valores no sensibles se declaran en `wrangler.toml`. Los bindings y secretos deben configurarse en el entorno Cloudflare según el código: `SURVEY_DB` proporciona almacenamiento D1; variables `HF_*` seleccionan repositorios, ramas y prefijos; `HF_TOKEN` o `HF_SUBSETS_TOKEN` permiten acceso autenticado. No se incluyen ni deben escribirse valores secretos en archivos versionados.

`schema/survey.sql` y `schema_subsets.sql` definen las tablas empleadas. `scripts/deploy.sh` describe la rutina de despliegue. Para el procedimiento completo, consulte `../../docs/despliegue.md`.

## Validación

La prueba local es `node --test tests/test_cloudflare_worker.mjs`. Las integraciones externas de Hugging Face/D1 deben verificarse aparte, con un entorno de pruebas y sin datos sensibles.
