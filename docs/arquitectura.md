# Arquitectura

## Vista de componentes

Dermica se organiza en una aplicación Android nativa, servicios de catálogo y recepción, paquetes compartidos, recursos de datos y herramientas del ciclo de modelo. `apps/mobile-android` implementa en Kotlin y Jetpack Compose la experiencia móvil, la persistencia local y la inferencia ONNX en el dispositivo. Los servicios entregan metadatos y artefactos almacenados en Hugging Face.

El Worker es la pieza que además recibe respuestas SUS y validaciones de subconjuntos. D1 conserva métricas y versiones de consentimiento/aplicación; Hugging Face es el origen de artefactos y subconjuntos. La escritura del archivo público de validación en Hugging Face se intenta como operación de mejor esfuerzo después de guardar D1: el Worker responde a partir de D1 aunque la publicación externa falle.

`packages/` alberga contrato de API y textos compartidos, aunque los textos visibles también aparecen directamente en componentes. `datasets/` incluye la documentación y herramientas del catálogo de subconjuntos; `scripts/` prepara entornos, valida componentes y automatiza cargas de datos. El Worker es el único backend del repositorio y concentra catálogo, descargas, encuestas y validaciones.

## Aplicación Android

`MainActivity.kt` presenta pantallas, navegación, consentimiento y coordina los flujos de imagen, subconjuntos, historial y encuesta. `NativeEngine.kt` concentra DataStore, solicitudes HTTP, administración/verificación de modelos, ejecución ONNX e historial. `SubsetLogic.kt` mantiene reglas puras para selecciones, elegibilidad, métricas y puntuación SUS; `SubsetLogicTest.kt` cubre esas reglas y la conversión FP16. La descarga e inferencia síncronas se delegan a hilos de E/S desde la interfaz.

## Flujo de inferencia

1. La aplicación Android verifica el consentimiento vigente y consulta el modelo instalado.
2. Descarga de forma explícita el artefacto, valida metadatos/hash según el gestor y carga el modelo en el ejecutor.
3. La imagen se obtiene del selector local, se normaliza y se transforma a tensor para inferencia ONNX; el resultado y su referencia local se guardan en historial.
4. La interfaz muestra probabilidades y confianza con una advertencia de que la salida es apoyo de tamizaje, no diagnóstico.

Las imágenes individuales no se envían al Worker por el flujo de inferencia observado. En el flujo de subconjuntos se descargan archivos del repositorio y se envían selecciones y versiones al endpoint de validación; los datos exactos transmitidos se describen en el código.

## Flujo de datos ML

`ml/src/dermica_ml/datos.py` valida el CSV vigente de Kaggle, hashes, rutas, recuentos y separación por lesión antes de crear enlaces simbólicos para entrenamiento/validación. Los subconjuntos de participación están en HF y no entran al pipeline ML. `entrenar.py` entrena ConvNeXt-Tiny; `evaluar.py` mide clasificación por argmax; `exportar_fp16.py` exporta ONNX, compara métricas con límites absolutos y registra tamaño/SHA-256 para verificar el artefacto publicado.

## Límites

La arquitectura no contiene evidencia de validación clínica independiente, aprobación regulatoria ni garantías de privacidad más allá de los flujos implementados. El catálogo remoto y servicios externos dependen de disponibilidad y configuración de terceros. La persistencia local de historial no es un repositorio clínico ni garantiza copia de seguridad.
