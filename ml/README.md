# Aprendizaje automático

El paquete `dermica_ml` prepara metadatos de imágenes Kaggle, crea enlaces de entrenamiento/validación, entrena un clasificador ConvNeXt-Tiny binario, calcula métricas y exporta un ONNX FP16 sometido a umbrales de regresión. Los resultados se escriben bajo `outputs/`; los datos de trabajo se organizan bajo `data/`.

Las clases se ordenan como `BCC` y `No_BCC`, y el índice cero corresponde a BCC en las métricas y el umbral. La preparación valida integridad SHA-256, aislamiento entre particiones y cantidades esperadas antes de preparar enlaces. Los subconjuntos de participación no se incorporan a `train`/`val`.

Las comprobaciones unitarias se encuentran en `tests/`. Entrenar, descargar datos, exportar y evaluar requiere dependencias/artefactos y puede usar recursos externos; no equivale a validar utilidad clínica.
