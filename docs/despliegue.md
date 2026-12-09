# Despliegue y operación

Este runbook describe las dependencias visibles en el código. Los nombres de recursos concretos (cuenta, zona, dominio, base de datos y repositorios) deben obtenerse del entorno de despliegue; no se registran secretos aquí.

## Hugging Face

1. Publique el modelo móvil en el repositorio de modelos configurado por `HF_REPO_ID`, rama `HF_BRANCH`, bajo `HF_MOBILE_PREFIX` (por omisión el Worker usa `mobile`). El catálogo incluye extensiones ONNX y JSON y agrupa los artefactos por versión.
2. Publique subconjuntos y manifiestos en el dataset indicado por `HF_SUBSETS_REPO_ID` y `HF_SUBSETS_BRANCH`. Las imágenes deben respetar el patrón que filtra `subsetTree`; el archivo de verdad oficial se busca en `private/ground_truth/<id>.json`.
3. Configure `HF_TOKEN` y, cuando corresponda, `HF_SUBSETS_TOKEN` como secretos del runtime. No almacene ni imprima los valores. El token de subconjuntos tiene precedencia sobre `HF_TOKEN`.
4. Confirme que la API del repositorio y sus rutas de descarga son accesibles desde el Worker. Las descargas pasan a través del Worker con redirección y transferencia en streaming.

## D1 y Worker

1. Cree la base D1 y enlácela con el nombre `SURVEY_DB`.
2. Para una base nueva, aplique `services/worker/schema/survey.sql` y `services/worker/schema_subsets.sql`. En una base existente, el directorio `services/worker/migrations/` es la fuente de verdad: `0001_initial.sql` registra el esquema anterior y `0002_subset_validation_groups.sql` cambia la clave a `(group_name, subset_id)` y clasifica los IDs históricos por rango. Las filas fuera de esos rangos quedan en `LEGACY` y el Worker las usa como respaldo.
3. Antes de actualizar, `services/worker/scripts/deploy.sh` exporta la D1 remota a `~/.config/dermica/backups/` con permisos privados. También muestra el estado de migraciones y consulta `d1 migrations apply`; Wrangler conserva su registro de migraciones, toma una copia de seguridad al aplicar y revierte una migración fallida. No ejecutes el archivo SQL manualmente ni elimines el registro `d1_migrations`.
4. El mismo script despliega inmediatamente el Worker tras migrar. Si prefieres separar fases, usa desde `services/worker/` `npx wrangler d1 migrations list dermica-survey --remote`, inspecciona el plan, aplica con `npx wrangler d1 migrations apply dermica-survey --remote` y ejecuta `npx wrangler deploy` enseguida.
5. El script conserva el inventario de versiones previo en el directorio privado de respaldos. Si hay que revertir, restaura la D1 con Time Travel y luego vuelve al Worker anterior con `npx wrangler rollback <VERSION_ID>`. Si se restaura el SQL exportado en una D1 nueva, actualiza el binding `SURVEY_DB` para apuntar a esa base y vuelve a desplegar el código anterior como una versión nueva. `wrangler rollback` no restaura el estado D1 ni cambia sus bindings.
6. El smoke test del script consulta `/health`, `/versions/latest`, sigue la redirección Hugging Face y descarga una porción con rango desde `/mobile/models/latest/download`, revisa `/subsets/EXPERIMENTAL` y `/subsets/CONTROL`, y confirma que un grupo inválido devuelve 400. No envía validaciones de prueba a producción. Para probar escrituras, usa una D1 local con datos sintéticos y `wrangler d1 execute --local`.

El Worker guarda las métricas bajo la clave `(group_name, subset_id)` en D1 antes de intentar actualizar `subsets/<GROUP>/<id>/validacion.json` en Hugging Face. La escritura externa puede fallar sin invalidar la respuesta guardada en D1; opere y audite ambas fuentes si se requiere consistencia.

## Aplicación Android y artefactos

La aplicación Android obtiene catálogo y artefactos del Worker configurado en `NativeEngine.kt`. Publique `model.onnx` junto a `model_manifest.json` en el mismo commit bajo el prefijo móvil. Desde `ml/`, `PYTHONPATH=src python -m dermica_ml.publicar_mobile` valida nombre, `fp16_accepted`, SHA-256 de 64 caracteres y tamaño sin escribir al repo; agregue `--publish` para enviar la pareja en un único commit. El manifiesto debe declarar el SHA-256 y tamaño del ONNX final. La app prefiere el digest del manifiesto, usa el del catálogo como respaldo y continúa con aviso si ambos faltan o no son válidos. Conserva la ruta y metadatos del modelo instalado en DataStore. Una publicación no equivale a validación clínica.

Las métricas de umbral del manifiesto ML son diagnósticos de entrenamiento/exportación. Android clasifica por argmax de las dos probabilidades y no lee ese bloque.

La selección de imágenes usa URI otorgadas por el selector de documentos de Android; la inferencia se ejecuta localmente. Las imágenes de subconjuntos sí se descargan desde el Worker a la caché local, y las selecciones profesionales se envían a la ruta de validación remota. El historial y la encuesta pendiente se guardan localmente en DataStore, pero el código no implementa una copia de seguridad remota del historial.

Las pruebas Kotlin del módulo Android se ejecutan desde `apps/mobile-android` con `./gradlew test`. Esta instrucción describe la validación disponible en el repositorio y no implica que se haya ejecutado ni que se haya producido un artefacto de despliegue.

## Operación segura

- No escriba tokens, claves, respuestas identificables ni datos de pacientes en archivos de configuración o logs.
- Use repositorios y bases de prueba al validar procedimientos.
- La verificación local no demuestra acceso a los recursos externos ni despliegue efectivo.
