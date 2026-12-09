# ADR-001: inferencia móvil local mediante ONNX

## Estado

Deducida del código existente.

## Contexto

La aplicación Android en Kotlin administra artefactos del modelo en el dispositivo y delega la inferencia al ejecutor ONNX. El Worker ofrece catálogo y descarga, mientras que el flujo de imagen única prepara la imagen en el cliente Android.

## Decisión observable

El modelo se distribuye desde Hugging Face a través del Worker y se ejecuta localmente en la aplicación Android; no se observa un endpoint de inferencia remota de imagen única. `NativeEngine` verifica tamaño y SHA-256 cuando esos metadatos están disponibles, carga el archivo con ONNX Runtime y prepara la imagen como tensor FP16 de 224 × 224 píxeles.

## Consecuencias y límites

La inferencia no requiere enviar la imagen individual al servicio, pero exige almacenamiento local, conectividad para descargar el modelo y soporte de ONNX Runtime compatible. La app clasifica por argmax (probabilidad mayor), igual que la evaluación estándar; la confianza presentada es la probabilidad de esa clase. Esto no demuestra calibración, privacidad integral ni validez diagnóstica. La normalización de canales está basada en ImageNet.
