# ADR-002: Worker como backend único

## Estado

Aceptada el 2026-12-09.

## Contexto

El repositorio llegó a incluir un servicio secundario que duplicaba parte del catálogo y descarga de modelos, pero no atendía encuestas ni validaciones. Esa copia requería otro conjunto de dependencias y pruebas sin aportar una capacidad necesaria al flujo activo.

## Decisión

Cloudflare Worker es el único backend: concentra salud, catálogo, descargas, encuestas, subconjuntos y validación con D1. Se retira la implementación duplicada para conservar un solo flujo operativo.

## Consecuencias

Hay una única implementación del contrato de backend que probar y desplegar. Cualquier servicio futuro deberá cubrir una necesidad concreta que el Worker no resuelva y mantener pruebas que demuestren esa capacidad adicional.
