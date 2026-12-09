package com.dermica.kotlin


import org.junit.Assert.*
import org.junit.Test

/**
 * Agrupa pruebas unitarias de las reglas deterministas usadas por la aplicación.
 * Cada caso verifica resultados y límites observables de las funciones puras,
 * sin depender de red, almacenamiento Android, modelo ni datos clínicos externos.
 */
class SubsetLogicTest {
    @Test fun historyPredictionReadsDirectProbabilitiesAndSupportsOldRows() {
        val current = SubsetLogic.historyPrediction("BCC", .12, .88, .88)
        assertEquals("NO_BCC", current.label)
        assertEquals(.12, current.bccProbability!!, 0.0)
        assertEquals(.88, current.noBccProbability!!, 0.0)
        assertEquals(.88, current.confidence!!, 0.0)

        val old = SubsetLogic.historyPrediction("NO_BCC", .2, null, null)
        assertEquals("NO_BCC", old.label)
        assertEquals(.2, old.bccProbability!!, 0.0)
        assertEquals(.8, old.noBccProbability!!, 0.0)
        assertEquals(.8, old.confidence!!, 0.0)

        val probabilityOnly = SubsetLogic.historyPrediction(null, .73, null, null)
        assertEquals("BCC", probabilityOnly.label)
        assertEquals(.73, probabilityOnly.confidence!!, 0.0)
    }

    @Test fun historyWithoutProbabilityKeepsOnlySavedLabelAndInvalidHasNoOutput() {
        val old = SubsetLogic.historyPrediction("BCC", null, null, null)
        assertEquals("BCC", old.label)
        assertFalse(old.invalid)
        assertFalse(old.hasProbabilities)
        assertNull(old.confidence)

        val empty = SubsetLogic.historyPrediction(null, null, null, null)
        assertNull(empty.label)
        assertFalse(empty.invalid)

        val invalid = SubsetLogic.historyPrediction("INVALID", .9, .1, .9)
        assertEquals("INVALID", invalid.label)
        assertTrue(invalid.invalid)
        assertFalse(invalid.hasProbabilities)
        assertNull(invalid.confidence)
    }

    @Test fun modelDigestPrefersValidManifestAndFallsBackToCatalog() {
        val manifest = "a".repeat(64)
        val catalog = "b".repeat(64)
        assertEquals(manifest, SubsetLogic.resolveModelDigest(manifest, catalog, null, null))
        assertEquals(catalog, SubsetLogic.resolveModelDigest("bad", "0", catalog, null))
        assertEquals("c".repeat(64), SubsetLogic.resolveModelDigest(null, null, "invalid", "c".repeat(64)))
        assertNull(SubsetLogic.resolveModelDigest("bad", null, null, "also-bad"))
    }

    @Test fun historicalSubsetGroupUsesOfficialIdRanges() {
        assertEquals("EXPERIMENTAL", SubsetLogic.groupForSubsetId("subset_001"))
        assertEquals("EXPERIMENTAL", SubsetLogic.groupForSubsetId("subset_030"))
        assertEquals("CONTROL", SubsetLogic.groupForSubsetId("subset_031"))
        assertEquals("CONTROL", SubsetLogic.groupForSubsetId("subset_060"))
        assertNull(SubsetLogic.groupForSubsetId("subset_000"))
        assertNull(SubsetLogic.groupForSubsetId("subset_061"))
    }

    @Test fun legacySubsetCacheMovesToGroupSpecificPath() {
        val root = java.nio.file.Files.createTempDirectory("dermica-subsets-test").toFile()
        try {
            val legacy = java.io.File(root, "subsets/subset_001").apply { mkdirs() }
            val cachedImage = java.io.File(legacy, "0-ISIC_1.jpg").apply { writeText("cached") }
            val oldPath = cachedImage.absolutePath
            assertTrue(SubsetLogic.migrateLegacySubsetCache(root, "EXPERIMENTAL", "subset_001"))
            val targetImage = java.io.File(root, "subsets/experimental/subset_001/0-ISIC_1.jpg")
            assertTrue(targetImage.isFile)
            assertEquals("cached", targetImage.readText())
            assertEquals(targetImage.canonicalFile, SubsetLogic.resolveMigratedCacheFile(root, "EXPERIMENTAL", "subset_001", oldPath))
            assertNull(SubsetLogic.resolveMigratedCacheFile(root, "EXPERIMENTAL", "subset_001", "/tmp/not-a-subset-image.jpg"))
            assertFalse(cachedImage.exists())
            assertFalse(legacy.exists())
            assertFalse(SubsetLogic.migrateLegacySubsetCache(root, "EXPERIMENTAL", "subset_001"))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test fun deletingSubsetCacheCleansGroupedAndLegacyLayoutsEvenWithoutGroup() {
        val root = java.nio.file.Files.createTempDirectory("dermica-subsets-delete-test").toFile()
        try {
            val id = "subset_999"
            val paths = listOf(
                java.io.File(root, "subsets/experimental/$id"),
                java.io.File(root, "subsets/control/$id"),
                java.io.File(root, "subsets/$id"),
            )
            paths.forEach { java.io.File(it, "cached.jpg").apply { parentFile?.mkdirs(); writeText("cache") } }
            assertTrue(SubsetLogic.deleteSubsetCache(root, "unknown", id))
            assertTrue(paths.none { it.exists() })

            val knownId = "subset_001"
            val experimental = java.io.File(root, "subsets/experimental/$knownId").apply { mkdirs() }
            val legacy = java.io.File(root, "subsets/$knownId").apply { mkdirs() }
            val otherGroup = java.io.File(root, "subsets/control/$knownId").apply { mkdirs() }
            assertTrue(SubsetLogic.deleteSubsetCache(root, null, knownId))
            assertFalse(experimental.exists())
            assertFalse(legacy.exists())
            assertTrue(otherGroup.exists())
        } finally {
            root.deleteRecursively()
        }
    }

    /**
     * Comprueba matriz y métricas al comparar los juicios del doctor con referencia oficial.
     * Incluye una imagen sin etiqueta de referencia para verificar exclusión y
     * una predicción IA distinta para asegurar que no interviene en el conteo.
     */
    @Test fun confusionAndMetricsMatchContract() {
        val result = SubsetLogic.metrics(listOf(
            MetricImage("BCC", "BCC", "BCC"),
            MetricImage("NO_BCC", "NO_BCC", "BCC"),
            MetricImage("NO_BCC", "BCC", null),
            MetricImage("BCC", "NO_BCC", "NO_BCC"),
            MetricImage(null, null, "BCC")
        ))
        assertEquals(1, result.tp)
        assertEquals(1, result.tn)
        assertEquals(1, result.fp)
        assertEquals(1, result.fn)
        assertEquals(50.0, result.ta, 0.0)
        assertEquals(1, result.nfs)
        assertEquals(50.0, result.peo, 0.0)
    }

    /**
     * Verifica precedencia de validado, historial local y disponibilidad en rótulos del catálogo.
     * Cubre los tres estados visibles esperados y su prioridad cuando coinciden.
     */
    @Test fun catalogStatePrefersValidatedThenHistoryThenAvailable() {
        assertEquals("Validado", SubsetLogic.catalogLabel("VALIDATED", true))
        assertEquals("En tu historial", SubsetLogic.catalogLabel("AVAILABLE", true))
        assertEquals("Disponible", SubsetLogic.catalogLabel("AVAILABLE", false))
    }

    /**
     * Valida mapa de selección para envío y rechazo de una imagen sin etiqueta profesional.
     * Las claves permanecen como nombres recibidos y las clases usan los valores
     * de protocolo BCC/NO_BCC.
     */
    @Test fun validationSelectionsRequireEveryImageAndUseServerLabels() {
        assertEquals(mapOf("a.jpg" to "BCC", "b.jpg" to "NO_BCC"),
            SubsetLogic.normalizeSelections(listOf("a.jpg" to "BCC", "b.jpg" to "NO_BCC")))
        assertThrows(IllegalArgumentException::class.java) {
            SubsetLogic.normalizeSelections(listOf("a.jpg" to "BCC", "b.jpg" to null))
        }
    }

    /**
     * Comprueba probabilidad de la clase presentada y el texto de salida ausente.
     * Incluye complementación para No-BCC y rechazo de NaN para evitar mostrar
     * probabilidades no finitas.
     */
    @Test fun probableDiagnosisUsesProbabilityOfDisplayedClass() {
        assertEquals("Es probable que sí se trate de carcinoma basocelular\nConfianza de la predicción: 80.0 %",
            SubsetLogic.probableDiagnosisText("BCC", .8))
        assertEquals("Es probable que no se trate de carcinoma basocelular\nConfianza de la predicción: 80.0 %",
            SubsetLogic.probableDiagnosisText("NO_BCC", .2, .8))
        assertEquals("Sin salida de la IA", SubsetLogic.probableDiagnosisText(null, .2))
        assertEquals("Sin salida de la IA", SubsetLogic.probableDiagnosisText("BCC", Double.NaN))
    }

    /**
     * Verifica que eliminar historial conserva el orden e IDs ajenos al objetivo.
     * El caso elimina un ID intermedio de una lista ordenada.
     */
    @Test fun deletingHistoryEntryOnlyRemovesItsId() {
        assertEquals(listOf(3L, 8L), SubsetLogic.historyIdsAfterDeletion(listOf(3L, 5L, 8L), 5L))
    }

    /**
     * Comprueba elegibilidad con referencia ausente, imagen incluida y grupo vacío.
     * Solo las imágenes con referencia exigen un diagnóstico profesional.
     */
    @Test fun validationAllowsExcludedButRequiresDoctorForEveryIncludedImage() {
        assertTrue(SubsetLogic.canValidate(listOf(MetricImage(null, null, null), MetricImage("BCC", "BCC", null))))
        assertFalse(SubsetLogic.canValidate(listOf(MetricImage("BCC", null, "BCC"))))
        assertFalse(SubsetLogic.canValidate(emptyList()))
    }

    /**
     * Contrasta codificación Float16 con patrones IEEE conocidos de cero y fracciones.
     * La máscara unsigned permite comparar bits almacenados en Short sin signo.
     */
    @Test fun float16PackingUsesIeeeHalfKnownValues() {
        assertEquals(0x0000, HalfPrecision.floatToHalf(0f).toInt() and 0xffff)
        assertEquals(0x3c00, HalfPrecision.floatToHalf(1f).toInt() and 0xffff)
        assertEquals(0xc000, HalfPrecision.floatToHalf(-2f).toInt() and 0xffff)
        assertEquals(0x3800, HalfPrecision.floatToHalf(.5f).toInt() and 0xffff)
    }

    /**
     * Verifica polaridad alternada del algoritmo SUS en resultados extremos.
     * Respuestas más favorables a todas las preguntas producen 100 y las opuestas 0.
     */
    @Test fun susScoringUsesAlternatingPolarity() {
        assertEquals(100, SubsetLogic.susScore(listOf(5,1,5,1,5,1,5,1,5,1)))
        assertEquals(0, SubsetLogic.susScore(listOf(1,5,1,5,1,5,1,5,1,5)))
    }

    /**
     * Comprueba el ciclo completo de la caché local de catálogos: serialización
     * con ETag, lectura, vigencia por TTL, rechazo de entradas caducadas,
     * ausentes o corruptas y marca de tiempo futura.
     */
    @Test fun catalogCacheRoundTripAndTtl() {
        val now = 1_000_000L
        val raw = SubsetLogic.cacheJson(now, "\"etag1\"", "[{\"id\":\"subset_001\"}]")
        val entry = SubsetLogic.parseCache(raw)
        assertEquals("\"etag1\"", entry?.etag)
        assertEquals("[{\"id\":\"subset_001\"}]", entry?.payload)
        assertTrue(SubsetLogic.isCacheFresh(entry, now + 60_000, 5 * 60_000))
        assertFalse(SubsetLogic.isCacheFresh(entry, now + 6 * 60_000, 5 * 60_000))
        assertFalse(SubsetLogic.isCacheFresh(null, now, 1000))
        assertFalse(SubsetLogic.isCacheFresh(entry, now - 1, 5 * 60_000))
        assertNull(SubsetLogic.parseCache("no-json"))
    }

    @Test fun manifestCacheHonorsTtlAndInvalidation() {
        val entry = SubsetLogic.parseCache(SubsetLogic.cacheJson(100L, "tag", """{"id":"s","images":[]}"""))
        assertTrue(SubsetLogic.manifestFresh(entry, 200L, 600L))
        assertFalse(SubsetLogic.manifestFresh(entry, 701L, 600L))
        assertFalse(SubsetLogic.manifestFresh(null, 200L, 600L))
        val invalidated: SubsetLogic.CacheEntry? = null
        assertFalse(SubsetLogic.manifestFresh(invalidated, 200L, 600L))
    }

    @Test fun inferenceSidecarRequiresMatchingImageHashAndSize() {
        val entry = SubsetLogic.InferenceCache(12, "abc", "BCC", .95, .05)
        assertTrue(SubsetLogic.inferenceCacheMatches(entry, 12, "ABC"))
        assertFalse(SubsetLogic.inferenceCacheMatches(entry, 12, "different"))
        assertFalse(SubsetLogic.inferenceCacheMatches(entry, 13, "abc"))
    }
}
