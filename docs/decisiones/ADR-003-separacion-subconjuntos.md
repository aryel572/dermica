# ADR-003: separación de subconjuntos respecto del entrenamiento

## Estado

Deducida de la validación de datos.

## Contexto

La versión vigente de Kaggle contiene solo `train` y `val`. Los 60 subconjuntos de participación y la verdad oficial están en el dataset privado de Hugging Face; el Worker consulta esa verdad y las apps no la descargan.

## Decisión observable

El pipeline ML prepara únicamente filas `train` y `val` de Kaggle. No descarga ni añade imágenes o etiquetas de subconjuntos al conjunto de entrenamiento.

## Consecuencias y límites

La separación reduce contaminación directa con los subconjuntos remotos. La coincidencia de IDs y hashes del snapshot actual no demuestra independencia estadística, representatividad ni validez clínica.
