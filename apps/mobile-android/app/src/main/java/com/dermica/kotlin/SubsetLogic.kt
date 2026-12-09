package com.dermica.kotlin


/**
 * Representa la verdad oficial, el juicio profesional y la predicción opcional de una imagen.
 * Los valores nulos indican ausencia de dato y se interpretan de forma distinta
 * según el campo: una referencia nula excluye la imagen de métricas; el modelo
 * nulo no impide calcular el acuerdo profesional.
 */
/**
 * Proporciona a los cálculos puros las tres etiquetas posibles de una imagen.
 * `official` puede ser nula para excluir el caso de métricas, `doctor` expresa
 * la selección que se compara con referencia y `model` queda disponible para
 * contexto, aunque las métricas de acuerdo profesional no la utilizan.
 */
data class MetricImage(val official: String?, val doctor: String?, val model: String?)
/**
 * Encapsula reglas deterministas compartidas por el cliente y sus pruebas.
 * No accede a Android, red o almacenamiento; valida entradas y produce
 * etiquetas, métricas y puntuaciones a partir de los valores recibidos.
 */
object SubsetLogic {
    /**
     * Exige al menos una imagen y una etiqueta BCC/NO_BCC para cada una y crea el mapa para API.
     * Rechaza valores pendientes o etiquetas desconocidas con mensaje dirigido al
     * usuario; conserva nombres exactos como claves, por lo que nombres repetidos
     * se colapsan al construir el mapa.
     */
    fun normalizeSelections(images: List<Pair<String, String?>>): Map<String, String> {
        require(images.isNotEmpty() && images.all { it.second == "BCC" || it.second == "NO_BCC" }) {
            "Selecciona un diagnóstico para todas las imágenes."
        }
        return images.associate { (name, diagnosis) -> name to diagnosis!! }
    }

    /**
     * Muestra la clase de mayor probabilidad (argmax) con su probabilidad
     * directa del softmax, sin aplicar complementos salvo en registros antiguos
     * sin esa probabilidad almacenada. Un valor inválido, ausente o fuera del
     * intervalo devuelve el texto de falta de salida y el formato decimal es
     * estable para cualquier configuración regional del dispositivo.
     */
    fun probableDiagnosisText(diagnosis: String?, rawProbability: Double?, noBccProbability: Double? = null): String {
        if ((diagnosis != "BCC" && diagnosis != "NO_BCC") || rawProbability == null ||
            !rawProbability.isFinite() || rawProbability !in 0.0..1.0) return "Sin salida de la IA"
        val noBcc = noBccProbability ?: (1.0 - rawProbability)
        return if (rawProbability >= noBcc) {
            "Es probable que sí se trate de carcinoma basocelular (${String.format(java.util.Locale.ROOT, "%.1f", rawProbability * 100)} %)"
        } else {
            "Es probable que no se trate de carcinoma basocelular (${String.format(java.util.Locale.ROOT, "%.1f", noBcc * 100)} %)"
        }
    }

    /**
     * Devuelve una lista nueva sin el identificador de historial eliminado.
     * No altera el orden de los restantes y elimina todas las ocurrencias
     * duplicadas de ese mismo ID.
     */
    fun historyIdsAfterDeletion(ids: List<Long>, deletedId: Long): List<Long> = ids.filterNot { it == deletedId }

    /**
     * Resuelve el estado visible del catálogo con prioridad VALIDATED, historial y disponibilidad.
     * Los estados remotos desconocidos se tratan como no validados.
     */
    fun catalogLabel(status: String, inHistory: Boolean): String =
        if (status == "VALIDATED") "Validado" else if (inHistory) "En tu historial" else "Disponible"

    /**
     * Nombre visible de un subconjunto a partir de su identificador remoto.
     * Conserva el id interno (`subset_001`) para API, D1 y ground truth, pero
     * la interfaz muestra "Subconjunto 1"; un id que no siga ese patrón se
     * devuelve tal cual para no perder información.
     */
    fun displayName(id: String): String {
        val number = Regex("^subset_(\\d+)$").find(id.trim())?.groupValues?.get(1)?.toIntOrNull()
        return if (number != null) "Subconjunto $number" else id
    }
    /**
     * Decide si el subconjunto tiene selección suficiente para validarse.
     * Requiere lista no vacía; imágenes sin referencia oficial no requieren juicio,
     * mientras que toda imagen incluida debe tener diagnóstico profesional.
     */
    fun canValidate(images: List<MetricImage>): Boolean =
        images.isNotEmpty() && images.all { it.official == null || it.doctor != null }

    /**
     * Calcula TP/TN/FP/FN comparando diagnóstico profesional con referencia oficial.
     * Omite imágenes sin referencia, no utiliza la predicción del modelo y devuelve
     * TA como porcentaje, NFS como conteo FP y PEO como porcentaje de FN entre
     * referencias BCC. Denominadores vacíos producen cero, evitando NaN.
     */
    fun metrics(images: List<MetricImage>): SubsetMetrics {
        
        var tp = 0; var tn = 0; var fp = 0; var fn = 0
        images.forEach { image ->
            val official = image.official ?: return@forEach
            val doctor = image.doctor == "BCC"
            when {
                official == "BCC" && doctor -> tp++
                official != "BCC" && !doctor -> tn++
                doctor -> fp++
                else -> fn++
            }
        }
        val n = tp + tn + fp + fn
        return SubsetMetrics(tp, tn, fp, fn, if (n == 0) 0.0 else 100.0 * (tp + tn) / n, fp, if (tp + fn == 0) 0.0 else 100.0 * fn / (tp + fn))
    }

    /**
     * Calcula SUS para diez respuestas de escala 1–5 con polaridad alternada.
     * Las respuestas impares restan uno y las pares se invierten respecto de
     * cinco; la suma se multiplica por 2,5 mediante división entera equivalente
     * para valores válidos. Una longitud o respuesta fuera de rango falla por
     * la precondición.
     */
    fun susScore(scores: List<Int>): Int {
        require(scores.size == 10 && scores.all { it in 1..5 })
        val sum = scores.mapIndexed { index, score -> if (index % 2 == 0) score - 1 else 5 - score }.sum()
        return sum * 5 / 2
    }
}
