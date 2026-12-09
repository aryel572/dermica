# Integración Android

Este proyecto aloja el módulo Android usado por la aplicación. El código Kotlin incluido en `app/src/main/java/com/dermica/kotlin/` implementa la actividad y la ruta nativa de procesamiento/decodificación que consume React Native. `SubsetLogic.kt` concentra reglas de subconjuntos y cuenta con pruebas unitarias.

El código visible incluye una actividad nativa, un motor de inferencia y lógica de subconjuntos. La implementación concreta del empaquetado y sus parámetros se encuentra en los archivos Gradle del módulo. Las salidas de `build/` son artefactos generados, no fuentes para editar.

La evidencia examinada no basta para afirmar compatibilidad con una versión concreta de Android, un conjunto completo de dispositivos o la certificación de un modelo. Las pruebas de Kotlin no equivalen a validación clínica.
