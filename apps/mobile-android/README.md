# Integración Android

Este directorio contiene la aplicación Android nativa de Dermica. La interfaz y la coordinación de navegación están implementadas con Kotlin y Jetpack Compose en `app/src/main/java/com/dermica/kotlin/MainActivity.kt`; no depende de un cliente móvil externo para renderizar sus pantallas. `NativeEngine.kt` integra DataStore, el Worker, la gestión de descargas e inferencia ONNX, mientras que `SubsetLogic.kt` concentra reglas de validación y métricas.

`app/src/test/java/com/dermica/kotlin/SubsetLogicTest.kt` contiene pruebas unitarias de reglas de selección, métricas, elegibilidad, puntuación SUS y conversión FP16. La configuración de compilación y dependencias está en los archivos Gradle del módulo. Las salidas de `build/` son artefactos generados, no fuentes para editar.

La evidencia examinada no basta para afirmar compatibilidad con una versión concreta de Android, un conjunto completo de dispositivos o la certificación de un modelo. Las pruebas de Kotlin no equivalen a validación clínica.
