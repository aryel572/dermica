# ADR-001: inferencia móvil local mediante ONNX

## Estado

Deducida del código existente.

## Contexto

La app administra artefactos del modelo en el dispositivo y delega la inferencia al ejecutor ONNX. El Worker ofrece catálogo y descarga, mientras que el flujo de imagen única prepara la imagen en el cliente.

## Decisión observable

El modelo se distribuye desde Hugging Face a través del servicio y se ejecuta localmente en el cliente móvil; no se observa un endpoint de inferencia remota de imagen única.

## Consecuencias y límites

La inferencia no requiere enviar la imagen individual al servicio, pero exige almacenamiento, descarga y soporte nativo compatibles. Esta decisión técnica no demuestra privacidad integral ni validez diagnóstica.
