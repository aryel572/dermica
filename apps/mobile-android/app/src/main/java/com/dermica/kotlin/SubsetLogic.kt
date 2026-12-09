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

/** Clasificación de una entrada histórica con probabilidades opcionales. */
data class HistoryPrediction(
    val label: String?,
    val invalid: Boolean,
    val hasProbabilities: Boolean,
    val bccProbability: Double?,
    val noBccProbability: Double?,
    val confidence: Double?,
)
/**
 * Encapsula reglas deterministas compartidas por el cliente y sus pruebas.
 * No accede a Android, red o almacenamiento; valida entradas y produce
 * etiquetas, métricas y puntuaciones a partir de los valores recibidos.
 */
object SubsetLogic {
    /**
     * Resuelve una predicción histórica usando probabilidades directas cuando
     * existen y complementos solo para registros antiguos. Si no hay ninguna,
     * conserva una etiqueta BCC/NO_BCC guardada sin inventar confianza.
     */
    fun historyPrediction(
        verdict: String?,
        bccProbability: Double?,
        noBccProbability: Double?,
        confidence: Double?,
    ): HistoryPrediction {
        if (verdict == "INVALID") return HistoryPrediction("INVALID", true, false, null, null, null)
        fun probability(value: Double?): Double? = value?.takeIf { it.isFinite() && it in 0.0..1.0 }
        val bcc = probability(bccProbability)
        val noBcc = probability(noBccProbability)
        if (bcc != null || noBcc != null) {
            val resolvedBcc = bcc ?: (1.0 - noBcc!!)
            val resolvedNoBcc = noBcc ?: (1.0 - resolvedBcc)
            return HistoryPrediction(
                if (resolvedBcc >= resolvedNoBcc) "BCC" else "NO_BCC",
                false,
                true,
                resolvedBcc,
                resolvedNoBcc,
                probability(confidence) ?: maxOf(resolvedBcc, resolvedNoBcc),
            )
        }
        return HistoryPrediction(
            verdict?.takeIf { it == "BCC" || it == "NO_BCC" },
            false,
            false,
            null,
            null,
            null,
        )
    }

    /** Acepta únicamente hashes SHA-256 hexadecimales completos. */
    fun validSha256(value: String?): String? = value?.takeIf { it.matches(Regex("(?i)^[0-9a-f]{64}$")) }

    /** Prioriza el digest del manifiesto y usa el catálogo como respaldo. */
    fun resolveModelDigest(
        manifestFloat16Sha256: String?,
        manifestSha256: String?,
        catalogFloat16Sha256: String?,
        catalogSha256: String?,
    ): String? = sequenceOf(manifestFloat16Sha256, manifestSha256, catalogFloat16Sha256, catalogSha256)
        .mapNotNull(::validSha256)
        .firstOrNull()

    /** Resuelve el brazo histórico a partir del rango oficial de IDs. */
    fun groupForSubsetId(id: String): String? {
        val number = Regex("^subset_(\\d{3})$").matchEntire(id)?.groupValues?.get(1)?.toIntOrNull() ?: return null
        return when (number) {
            in 1..30 -> "EXPERIMENTAL"
            in 31..60 -> "CONTROL"
            else -> null
        }
    }

    /**
     * Mueve perezosamente la carpeta antigua `subsets/<id>` al layout por grupo.
     * Solo mueve entradas que no existan en el destino; los conflictos quedan
     * preservados en origen para no sobrescribir archivos cacheados recientes.
     */
    fun migrateLegacySubsetCache(cacheDir: java.io.File, group: String, subsetId: String): Boolean {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        val safeId = subsetId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val subsetsRoot = java.io.File(cacheDir, "subsets").canonicalFile
        val legacy = java.io.File(subsetsRoot, safeId).canonicalFile
        val target = java.io.File(java.io.File(subsetsRoot, group.lowercase()), safeId).canonicalFile
        require(legacy.parentFile == subsetsRoot && target.parentFile?.parentFile == subsetsRoot)
        if (!legacy.isDirectory) return false
        target.parentFile?.mkdirs()
        if (!target.exists() && legacy.renameTo(target)) return true
        target.mkdirs()
        var moved = false
        fun merge(source: java.io.File, destination: java.io.File) {
            source.listFiles()?.forEach { child ->
                val dest = java.io.File(destination, child.name)
                if (!dest.exists() && child.renameTo(dest)) {
                    moved = true
                } else if (child.isDirectory && dest.isDirectory) {
                    merge(child, dest)
                    if (child.listFiles()?.isEmpty() == true) child.delete()
                }
            }
        }
        merge(legacy, target)
        if (legacy.listFiles()?.isEmpty() == true) legacy.delete()
        return moved
    }

    /** Resuelve al nuevo archivo una URI histórica que apuntaba dentro del caché plano. */
    fun resolveMigratedCacheFile(cacheDir: java.io.File, group: String, subsetId: String, oldPath: String): java.io.File? {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        val safeId = subsetId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val root = java.io.File(cacheDir, "subsets").canonicalFile
        val legacy = java.io.File(root, safeId).canonicalFile
        val target = java.io.File(java.io.File(root, group.lowercase()), safeId).canonicalFile
        require(legacy.parentFile == root && target.parentFile?.parentFile == root)
        val oldFile = java.io.File(oldPath).canonicalFile
        val prefix = legacy.path + java.io.File.separator
        if (!oldFile.path.startsWith(prefix)) return null
        val relative = oldFile.path.removePrefix(prefix)
        val migrated = java.io.File(target, relative).canonicalFile
        val migratedParent = migrated.parentFile?.canonicalFile?.path ?: return null
        if ((migratedParent != target.path && !migratedParent.startsWith(target.path + java.io.File.separator)) || !migrated.isFile) return null
        return migrated
    }

    /** Borra el caché por grupo inferido y el antiguo; sin grupo/ID fiable limpia ambos brazos. */
    fun deleteSubsetCache(cacheDir: java.io.File, group: String?, subsetId: String): Boolean {
        val safeId = subsetId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val resolvedGroup = group?.takeIf { it == "EXPERIMENTAL" || it == "CONTROL" }
            ?: groupForSubsetId(subsetId)
        val groups = resolvedGroup?.let(::listOf) ?: listOf("EXPERIMENTAL", "CONTROL")
        val paths = groups.map { java.io.File(cacheDir, "subsets/${it.lowercase()}/$safeId") } +
            java.io.File(cacheDir, "subsets/$safeId")
        var deleted = false
        paths.forEach { path -> if (path.exists() && path.deleteRecursively()) deleted = true }
        return deleted
    }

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
        val confidence = String.format(java.util.Locale.ROOT, "%.1f", if (rawProbability >= noBcc) rawProbability * 100 else noBcc * 100)
        val message = if (rawProbability >= noBcc) "Es probable que sí se trate de carcinoma basocelular"
            else "Es probable que no se trate de carcinoma basocelular"
        return "$message\nConfianza de la predicción: $confidence %"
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
     * Entrada de caché local para catálogos y consultas al Worker: guarda el
     * instante de la última respuesta válida, el ETag opcional recibido y el
     * payload JSON ya descargado, de modo que la app pueda pintar datos al
     * instante y revalidar sin volver a bajar el cuerpo cuando el servidor
     * responde 304.
     */
    data class CacheEntry(val timestamp: Long, val etag: String?, val payload: String)

    /**
     * Decide si una entrada de caché sigue vigente para el TTL indicado.
     * Rechaza entradas ausentes o con marca de tiempo futura (reloj cambiado)
     * para no servir datos sin poder revalidarlos.
     */
    fun isCacheFresh(entry: CacheEntry?, now: Long, ttlMs: Long): Boolean =
        entry != null && now >= entry.timestamp && now - entry.timestamp < ttlMs

    /**
     * Serializa una entrada de caché a JSON de una línea para DataStore.
     * El ETag se guarda como null explícito cuando el servidor no lo envía.
     */
    fun cacheJson(timestamp: Long, etag: String?, payload: String): String =
        org.json.JSONObject().put("timestamp", timestamp).put("etag", etag ?: org.json.JSONObject.NULL)
            .put("payload", payload).toString()

    /**
     * Reconstruye una entrada de caché desde DataStore. Devuelve null si el
     * valor está ausente o corrupto, para que el llamador consulte la red.
     */
    fun parseCache(raw: String?): CacheEntry? = raw?.let {
        runCatching {
            val json = org.json.JSONObject(it)
            CacheEntry(json.getLong("timestamp"), json.optString("etag").takeIf { value -> value.isNotBlank() },
                json.getString("payload"))
        }.getOrNull()
    }

    data class InferenceCache(val size: Long, val sha256: String, val verdict: String, val bcc: Double, val noBcc: Double)

    fun inferenceCacheMatches(entry: InferenceCache?, size: Long, sha256: String): Boolean =
        entry != null && entry.size == size && entry.sha256.equals(sha256, true) &&
            entry.verdict in setOf("BCC", "NO_BCC") && entry.bcc.isFinite() && entry.noBcc.isFinite()

    fun manifestFresh(entry: CacheEntry?, now: Long, ttlMs: Long): Boolean = isCacheFresh(entry, now, ttlMs)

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
