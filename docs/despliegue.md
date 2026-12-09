# Despliegue y operación

Este runbook describe las dependencias visibles en el código. Los nombres de recursos concretos (cuenta, zona, dominio, base de datos y repositorios) deben obtenerse del entorno de despliegue; no se registran secretos aquí.

## Hugging Face

1. Publique el modelo móvil en el repositorio de modelos configurado por `HF_REPO_ID`, rama `HF_BRANCH`, bajo `HF_MOBILE_PREFIX` (por omisión el Worker usa `mobile`). El catálogo incluye extensiones ONNX y JSON y agrupa los artefactos por versión.
2. Publique subconjuntos y manifiestos en el dataset indicado por `HF_SUBSETS_REPO_ID` y `HF_SUBSETS_BRANCH`. Las imágenes deben respetar el patrón que filtra `subsetTree`; el archivo de verdad oficial se busca en `private/ground_truth/<id>.json`.
3. Configure `HF_TOKEN` y, cuando corresponda, `HF_SUBSETS_TOKEN` como secretos del runtime. No almacene ni imprima los valores. El token de subconjuntos tiene precedencia sobre `HF_TOKEN`.
4. Confirme que la API del repositorio y sus rutas de descarga son accesibles desde el Worker. Las descargas pasan a través del Worker con redirección y transferencia en streaming.

## D1 y Worker

1. Cree la base D1 y enlácela con el nombre `SURVEY_DB`.
2. Aplique las definiciones de `services/worker/schema/survey.sql` y `services/worker/schema_subsets.sql` al entorno objetivo; confirme que corresponden al esquema que usa `src/index.js`.
3. Configure variables no secretas en `wrangler.toml` o en configuración de entorno Cloudflare, y secretos mediante el mecanismo de secretos de Cloudflare.
4. Revise `services/worker/scripts/deploy.sh` y despliegue con el entorno previsto.
5. Verifique `/health`, catálogo `/models`, versiones `/versions`, catálogo `/subsets` y una ruta de descarga. Pruebe `/survey` y validaciones solo con datos sintéticos y base de pruebas.

El Worker guarda las métricas de validación en D1 antes de intentar actualizar `subsets/<id>/validacion.json` en Hugging Face. La escritura externa puede fallar sin invalidar la respuesta guardada en D1; opere y audite ambas fuentes si se requiere consistencia.

## API espejo opcional

La API FastAPI usa `HF_REPO_ID`, `HF_BRANCH`, `HF_MOBILE_PREFIX` y `HF_TOKEN`. Es una implementación acotada de catálogo/descarga y no reemplaza endpoints de Worker para encuestas ni subconjuntos. Al ejecutarla detrás de infraestructura externa, limite exposición según las políticas de despliegue del entorno.

## Aplicación Android y artefactos

La aplicación Android obtiene catálogo y artefactos del Worker configurado en `NativeEngine.kt`. Publique el modelo ONNX en el prefijo móvil del repositorio que consulta el Worker y asegúrese de que sus metadatos de versión, tamaño y SHA-256 correspondan al artefacto. La app descarga el archivo a almacenamiento privado, valida tamaño/hash cuando el catálogo los proporciona, carga la sesión ONNX y conserva en DataStore la ruta y metadatos del modelo instalado. Una publicación de modelo no debe tratarse como despliegue validado solo por estar disponible para descarga.

La selección de imágenes usa URI otorgadas por el selector de documentos de Android; la inferencia se ejecuta localmente. Las imágenes de subconjuntos sí se descargan desde el Worker a la caché local, y las selecciones profesionales se envían a la ruta de validación remota. El historial y la encuesta pendiente se guardan localmente en DataStore, pero el código no implementa una copia de seguridad remota del historial.

Las pruebas Kotlin del módulo Android se ejecutan desde `apps/mobile-android` con `./gradlew test`. Esta instrucción describe la validación disponible en el repositorio y no implica que se haya ejecutado ni que se haya producido un artefacto de despliegue.

## Operación segura

- No escriba tokens, claves, respuestas identificables ni datos de pacientes en archivos de configuración o logs.
- Use repositorios y bases de prueba al validar procedimientos.
- La verificación local no demuestra acceso a los recursos externos ni despliegue efectivo.
