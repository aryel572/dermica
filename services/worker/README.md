# Cloudflare Worker

El Worker expone estado de salud, catálogo/versiones y descargas del modelo móvil; además sirve el catálogo de subconjuntos y recibe encuestas SUS y validaciones profesionales. El código filtra los archivos móviles bajo un prefijo Hugging Face, permite únicamente las extensiones configuradas, sigue todas las páginas del árbol remoto (con límite de seguridad), transmite descargas en streaming y restringe los métodos de escritura a rutas explícitas.

## Configuración

Los valores no sensibles se declaran en `wrangler.toml`. Los bindings y secretos deben configurarse en el entorno Cloudflare según el código: `SURVEY_DB` proporciona almacenamiento D1; variables `HF_*` seleccionan repositorios, ramas y prefijos; `HF_TOKEN` o `HF_SUBSETS_TOKEN` permiten acceso autenticado. No se incluyen ni deben escribirse valores secretos en archivos versionados.

`schema/survey.sql` y `schema_subsets.sql` definen las tablas para una instalación nueva. La identidad de validación es `(group_name, subset_id)`. Las instalaciones existentes deben aplicar, en orden, las migraciones versionadas de `migrations/`: la segunda asigna `subset_001`–`subset_030` a `EXPERIMENTAL`, `subset_031`–`subset_060` a `CONTROL` y reserva `LEGACY` para IDs desconocidos. Wrangler registra lo aplicado y evita repetirlo; además `schema_versions` deja visible la versión activa. El Worker consulta `LEGACY` como respaldo para no permitir una segunda validación si queda alguna fila antigua sin clasificar. `scripts/deploy.sh` exporta primero un respaldo privado, aplica migraciones y despliega el Worker. Para el procedimiento completo, consulte `../../docs/despliegue.md`.

## Validación

Las pruebas son `node --test tests/test_cloudflare_worker.mjs` y `python3 scripts/verify_d1_migration.py`. La segunda abre SQLite en memoria, aplica los esquemas/migraciones y ejecuta las mismas sentencias SQL que usa el Worker. Las integraciones externas de Hugging Face/D1 se verifican aparte, sin publicar datos sintéticos en los subconjuntos de producción.
