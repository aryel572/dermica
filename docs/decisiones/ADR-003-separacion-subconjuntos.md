# ADR-003: separación de subconjuntos respecto del entrenamiento

## Estado

Deducida de la validación de datos.

## Contexto

El preparador de datos valida conjuntos `train`, `val` y `subset`, exige ausencia de solapamiento de archivos y claves de lesión, y genera enlaces de entrenamiento solo para filas que no son `subset`.

## Decisión observable

Los subconjuntos destinados a participación/validación se mantienen fuera del directorio de entrenamiento y validación preparado.

## Consecuencias y límites

La separación reduce contaminación directa entre los subconjuntos catalogados y las particiones de entrenamiento observadas. No prueba por sí sola independencia estadística, representatividad ni ausencia de duplicados externos.
