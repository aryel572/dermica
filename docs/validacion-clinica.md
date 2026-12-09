# Validación clínica y participación

## Alcance del flujo implementado

La aplicación presenta la validación de subconjuntos como participación de un profesional de salud. Obtiene del catálogo remoto imágenes numeradas, ejecuta la IA local y solicita una etiqueta BCC/No-BCC para cada imagen. El cliente envía al Worker nombres de imagen, diagnósticos seleccionados y versiones de aplicación/consentimiento. El Worker verifica que la selección corresponda exactamente a las imágenes oficiales, compara con `private/ground_truth/<id>.json` y almacena conteos/métricas.

El flujo evita aceptar etiquetas omitidas o adicionales. Si el subconjunto ya tiene fila en D1, el Worker devuelve conflicto con las métricas existentes; la validación es de una sola entrada por identificador. Las imágenes con etiqueta oficial ausente se contabilizan como excluidas en el cliente, pero las validaciones remotas requieren coincidencia exacta con etiquetas oficiales para las imágenes que integran el conjunto.

## Métricas observables

- **TP**: referencia BCC y selección BCC.
- **TN**: referencia No-BCC y selección No-BCC.
- **FP**: referencia No-BCC y selección BCC.
- **FN**: referencia BCC y selección No-BCC.
- **TA**: porcentaje de aciertos, `100 × (TP + TN) / total`.
- **NFS**: número de falsos positivos (`FP`).
- **PEO**: porcentaje de omisiones entre los casos BCC, `100 × FN / (TP + FN)`; si no hay positivos de referencia, el código devuelve cero.

El evaluador de la app incluye exclusiones y fallos del modelo en su resumen. La pantalla y el backend deben interpretarse conforme a sus denominadores concretos: TA se calcula sobre casos procesados con referencia; NFS es conteo; PEO es tasa condicionada a casos BCC.

## Encuesta SUS

La encuesta tiene diez puntuaciones enteras entre 1 y 5, nombre o modo anónimo y tipo de activación (imagen/subconjunto). El Worker valida la forma y guarda las respuestas sin calcular SUS; la puntuación y análisis del estudio quedan fuera de este endpoint. Si falla la red o la respuesta no es HTTP 201, la app guarda el payload para reintento. El modo anónimo omite el nombre según el contrato del cliente.

## Interpretación y límites

Estas rutas aportan instrumentación de participación y métricas computadas contra las etiquetas disponibles; no constituyen por sí solas un protocolo de investigación, análisis estadístico, revisión ética, diagnóstico, evaluación de sensibilidad clínica ni evidencia de efectividad. El código no documenta reclutamiento, tamaño muestral, intervalos de confianza, criterios de inclusión ni evaluación de sesgos. Antes de usar resultados como evidencia clínica se requiere un protocolo independiente, revisión pertinente, control de calidad de etiquetas y análisis por población/dispositivo.
