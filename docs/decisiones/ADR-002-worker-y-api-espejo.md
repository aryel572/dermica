# ADR-002: Worker como servicio completo y API espejo acotada

## Estado

Deducida de las rutas implementadas.

## Contexto

El Worker atiende catálogo de modelos y subconjuntos, descargas, encuestas y validaciones con D1. El API FastAPI implementa salud, catálogo/versiones y proxy de descarga de modelos.

## Decisión observable

El Worker es el único de los dos servicios que implementa el flujo de encuesta/validación observado; el espejo se limita al catálogo y descarga de modelos.

## Consecuencias y límites

No se pueden intercambiar los servicios de forma transparente para los flujos completos de la app. La implementación compartida de catálogo no elimina diferencias en caché, rutas, persistencia o capacidades.
