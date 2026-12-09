# Arquitectura

## Vista de componentes

Dermica separa cliente móvil, catálogo/recepción, recursos compartidos y ciclo de modelo. El cliente React Native mantiene la experiencia y la inferencia ONNX en el dispositivo. Android aporta funcionalidades nativas de acceso a píxeles. iOS dispone de fuente Swift independiente. Los servicios entregan metadatos y artefactos almacenados en Hugging Face.

El Worker es la pieza que además recibe respuestas SUS y validaciones de subconjuntos. D1 conserva métricas y versiones de consentimiento/aplicación; Hugging Face es el origen de artefactos y subconjuntos. La escritura del archivo público de validación en Hugging Face es best-effort después de guardar D1: el Worker responde a partir de D1 aunque la publicación externa falle.

`services/api-espejo` replica el catálogo de modelos y descargas con caché en memoria, pero no las capacidades de encuesta/validación del Worker. `packages/` alberga contrato de API y textos compartidos, aunque los textos visibles también aparecen directamente en componentes.

## Flujo de inferencia

1. El cliente verifica consentimiento vigente y consulta el modelo instalado.
2. Descarga de forma explícita el artefacto, valida metadatos/hash según el gestor y carga el modelo en el ejecutor.
3. La imagen se obtiene del selector local, se normaliza y se transforma a tensor para inferencia ONNX; el resultado y su referencia local se guardan en historial.
4. La interfaz muestra probabilidades y confianza con una advertencia de que la salida es apoyo de tamizaje, no diagnóstico.

Las imágenes individuales no se envían al Worker por el flujo de inferencia observado. En el flujo de subconjuntos se descargan archivos del repositorio y se envían selecciones y versiones al endpoint de validación; los datos exactos transmitidos se describen en el código.

## Flujo de datos ML

`ml/src/dermica_ml/datos.py` valida el CSV, hashes, rutas, recuentos y separación de subconjuntos antes de crear enlaces simbólicos para entrenamiento/validación. `entrenar.py` entrena ConvNeXt-Tiny y guarda checkpoint/manifest; `evaluar.py` mide clasificación; `exportar_fp16.py` exporta ONNX y compara métricas con límites absolutos.

## Límites

La arquitectura no contiene evidencia de validación clínica independiente, aprobación regulatoria ni garantías de privacidad más allá de los flujos implementados. El catálogo remoto y servicios externos dependen de disponibilidad y configuración de terceros. La persistencia local de historial no es un repositorio clínico ni garantiza copia de seguridad.
