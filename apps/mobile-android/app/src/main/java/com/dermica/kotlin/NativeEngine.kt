package com.dermica.kotlin






import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Log
import ai.onnxruntime.OnnxJavaType
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

private val Context.engineStore by preferencesDataStore(name = "dermica_engine")
private const val SERVER = "https://dermica-models.dermica.workers.dev"
private val MODEL_PATH = stringPreferencesKey("model_path")
private val MODEL_VERSION = stringPreferencesKey("model_version")
private val MODEL_SHA = stringPreferencesKey("model_sha256")
private val MODEL_SIZE = stringPreferencesKey("model_size")
private val HISTORY = stringPreferencesKey("history")
private val SURVEY_DONE = stringPreferencesKey("survey_completed")
private val SURVEY_PENDING = stringPreferencesKey("survey_pending")
private fun catalogCacheKey(group: String) = stringPreferencesKey("catalog_cache_${group.lowercase()}")
private fun manifestCacheKey(group: String, id: String) = stringPreferencesKey("manifest_cache_${group.lowercase()}_${id.replace(Regex("[^a-zA-Z0-9._-]"), "_")}")
private const val CATALOG_TTL_MS = 5 * 60 * 1000L
private const val MANIFEST_TTL_MS = 10 * 60 * 1000L

/**
 * Describe la versión publicada del artefacto ONNX disponible para descarga.
 * El tamaño y el hash pueden ser nulos cuando el catálogo remoto no los aporta,
 * en cuyo caso el gestor no puede aplicar esas verificaciones opcionales.
 */
data class ModelRelease(val version: String, val path: String, val size: Long?, val sha256: String?)
/**
 * Conserva la referencia local y la identidad verificada del modelo instalado.
 * La ruta apunta al almacenamiento privado de la aplicación; el tamaño y hash
 * se usan para detectar archivos incompletos o alterados al consultar la instalación.
 */
data class InstalledModel(val version: String, val path: String, val sha256: String, val size: Long)
/**
 * Agrupa la clasificación producida por la inferencia y sus probabilidades.
 * `verdict` usa las etiquetas BCC/NO_BCC; la confianza y ambas probabilidades
 * derivan de la salida softmax, y no representan una certeza clínica.
 */
data class Prediction(val verdict: String, val confidence: Double, val bcc: Double, val noBcc: Double)
/**
 * Representa una imagen de un subconjunto junto a predicción y juicios.
 * Los campos opcionales expresan falta de salida, etiqueta o error de proceso;
 * el identificador y URI se conservan para enlazar la imagen con historial/caché.
 */
data class SubsetImage(val id: String, val name: String, val uri: String, val modelDiagnosis: String?, val officialDiagnosis: String?, val error: String? = null, val rawProbability: Double? = null, val noBccProbability: Double? = null)
/**
 * Reúne los conteos de confusión y métricas mostrados para una validación.
 * `ta` y `peo` son porcentajes, mientras que `nfs` es el conteo de falsos
 * positivos; sus denominadores se calculan en la lógica de subconjuntos.
 */
data class SubsetMetrics(val tp: Int, val tn: Int, val fp: Int, val fn: Int, val ta: Double, val nfs: Int, val peo: Double)
/**
 * Elemento de catálogo remoto con cantidad, estado y grupo al que pertenece.
 * El grupo se añade a partir de la ruta consultada, pues cada catálogo se
 * solicita por separado al Worker.
 */
data class RemoteSubset(val id: String, val imageCount: Int, val status: String, val group: String)
/**
 * Metadatos remotos de una imagen individual descargable dentro del catálogo.
 * El nombre identifica la etiqueta usada para emparejar selecciones y la URL
 * permite obtener bytes mediante el Worker.
 */
data class RemoteSubsetImage(val name: String, val downloadUrl: String)
/**
 * Manifiesto de un subconjunto y su secuencia de imágenes.
 * La identidad se contrasta con la solicitada antes de construir este valor,
 * evitando continuar con una respuesta remota de identificador distinto.
 */
data class RemoteSubsetManifest(val id: String, val images: List<RemoteSubsetImage>)
/**
 * Resultado HTTP interpretado del envío de una validación remota.
 * Se conserva el código para distinguir éxito, conflicto y errores funcionales;
 * detalle y métricas son opcionales porque la respuesta puede no incluirlos.
 */
data class SubsetValidationResponse(val status: Int, val detail: String?, val metrics: SubsetMetrics?)

/**
 * Centraliza persistencia Android, acceso al Worker y ejecución ONNX nativa.
 * Mantiene una sesión de inferencia compartida y usa DataStore para referencias
 * del modelo, historial y encuesta. Las operaciones de red síncronas deben
 * invocarse fuera del hilo principal; los métodos suspendidos pueden tocar
 * almacenamiento asíncrono.
 */
object NativeEngine {
    private val http = OkHttpClient.Builder().connectTimeout(30, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
    private val env by lazy { OrtEnvironment.getEnvironment() }
    @Volatile private var session: OrtSession? = null

    /**
     * Recupera metadatos de modelo instalado y verifica tamaño y SHA-256 del archivo.
     * Devuelve null si faltan preferencias, el archivo no existe o no coincide;
     * ante hash incorrecto elimina archivo y claves guardadas. Errores de acceso
     * o de algoritmo criptográfico se propagan.
     */
    suspend fun installed(context: Context): InstalledModel? {
        
        val p = context.engineStore.data.first()
        val path = p[MODEL_PATH] ?: return null
        val file = File(path)
        val version = p[MODEL_VERSION] ?: return null
        val digest = p[MODEL_SHA] ?: return null
        val size = p[MODEL_SIZE]?.toLongOrNull() ?: return null
        if (!file.isFile || file.length() != size) return null
        val actual = file.inputStream().buffered().use { input ->
            val md = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(64 * 1024)
            while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) }
            md.digest().joinToString("") { "%02x".format(it) }
        }
        if (!actual.equals(digest, true)) { file.delete(); context.engineStore.edit { it.remove(MODEL_PATH); it.remove(MODEL_VERSION); it.remove(MODEL_SHA); it.remove(MODEL_SIZE) }; return null }
        return InstalledModel(version, path, digest, size)
    }

    /**
     * Consulta la versión más reciente del Worker y extrae su artefacto primario.
     * Requiere HTTP exitoso y JSON con versión/ruta; hash y tamaño son opcionales.
     * Las respuestas vacías o incompletas fallan con mensaje explícito.
     */
    fun latest(): ModelRelease {
        val request = Request.Builder().url("$SERVER/mobile/models/latest").get().build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("El servidor respondió con un error (código ${response.code}).")
            val json = JSONObject(response.body?.string() ?: error("Respuesta vacía del servidor."))
            val primary = json.optJSONObject("primary") ?: error("El catálogo no publicó la ruta ONNX primaria.")
            val path = primary.optString("path").takeIf { it.isNotBlank() }
                ?: error("El catálogo no publicó la ruta ONNX primaria.")
            val directory = path.substringBeforeLast('/', "")
            var manifest = JSONObject()
            val files = json.optJSONArray("files")
            val manifestPath = files?.let { listed ->
                (0 until listed.length()).map { listed.optJSONObject(it)?.optString("path").orEmpty() }
                    .firstOrNull { it == "$directory/model_manifest.json" }
            }
            if (manifestPath != null) {
                val encodedManifest = manifestPath.split('/').joinToString("/") {
                    java.net.URLEncoder.encode(it, "UTF-8").replace("+", "%20")
                }
                try {
                    http.newCall(Request.Builder().url("$SERVER/download/$encodedManifest").get().build()).execute().use { manifestResponse ->
                        if (!manifestResponse.isSuccessful) error("HTTP ${manifestResponse.code}")
                        manifest = JSONObject(manifestResponse.body?.string() ?: error("empty manifest"))
                    }
                } catch (e: Exception) {
                    Log.w("DermicaONNX", "No se pudo leer el manifiesto del modelo; se probará el digest del catálogo.", e)
                }
            } else {
                Log.w("DermicaONNX", "La versión no lista model_manifest.json; se probará el digest del catálogo.")
            }
            val digest = SubsetLogic.resolveModelDigest(
                manifest.optString("float16_sha256").takeIf { it != "null" },
                manifest.optString("sha256").takeIf { it != "null" },
                SubsetLogic.validSha256(json.optString("float16_sha256"))
                    ?: SubsetLogic.validSha256(primary.optString("float16_sha256")),
                SubsetLogic.validSha256(json.optString("sha256"))
                    ?: SubsetLogic.validSha256(primary.optString("sha256")),
            )
            if (digest == null) Log.w("DermicaONNX", "Sin SHA-256 válido en manifiesto ni catálogo; la descarga seguirá sin verificación por hash.")
            return ModelRelease(
                json.optString("version").takeIf { it.isNotBlank() } ?: path.substringBeforeLast('/', path), path,
                primary.optLong("size_bytes").takeIf { primary.has("size_bytes") && !primary.isNull("size_bytes") },
                digest,
            )
        }
    }

    /**
     * Comprueba que el endpoint de salud responda con estado exitoso.
     * Cierra la respuesta mediante use y lanza error ante HTTP no exitoso.
     */
    fun health() {
        http.newCall(Request.Builder().url("$SERVER/health").get().build()).execute().use { response ->
            if (!response.isSuccessful) error("El servidor respondió con un error (código ${response.code}).")
        }
    }

    /**
     * Lee el catálogo remoto de un grupo con caché local de 5 minutos.
     * Si la entrada guardada está vigente la devuelve sin red; si expiró la
     * revalida con If-None-Match (304 renueva el TTL sin re-descargar) y
     * `force` obliga a consultar al Worker. Requiere grupo válido, respuesta
     * exitosa y un JSON array; las entradas incompletas hacen fallar la lectura.
     */
    suspend fun subsets(context: Context, group: String, force: Boolean = false): List<RemoteSubset> {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        val key = catalogCacheKey(group)
        val entry = SubsetLogic.parseCache(context.engineStore.data.first()[key])
        val now = System.currentTimeMillis()
        if (!force && SubsetLogic.isCacheFresh(entry, now, CATALOG_TTL_MS)) return parseSubsets(entry!!.payload, group)
        val builder = Request.Builder().url("$SERVER/subsets/$group")
        entry?.etag?.let { builder.header("If-None-Match", it) }
        http.newCall(builder.get().build()).execute().use { response ->
            if (response.code == 304 && entry != null) {
                context.engineStore.edit { it[key] = SubsetLogic.cacheJson(now, entry.etag, entry.payload) }
                return parseSubsets(entry.payload, group)
            }
            if (!response.isSuccessful) error("Error del servidor (${response.code}).")
            val body = response.body?.string() ?: error("Respuesta vacía del servidor.")
            context.engineStore.edit {
                it[key] = SubsetLogic.cacheJson(now, response.header("ETag"), body)
                it.asMap().keys.filter { pref -> pref.name.startsWith("manifest_cache_${group.lowercase()}_") }.forEach { pref -> it.remove(pref) }
            }
            return parseSubsets(body, group)
        }
    }

    /** Convierte el cuerpo JSON del catálogo en elementos tipados de un grupo. */
    private fun parseSubsets(body: String, group: String): List<RemoteSubset> {
        val array = org.json.JSONArray(body)
        return (0 until array.length()).map { i ->
            val item = array.getJSONObject(i)
            RemoteSubset(item.getString("id"), item.optInt("imageCount"), item.getString("status"), group)
        }
    }

    /**
     * Descarga manifiesto de subconjunto y valida que su ID coincida con la solicitud.
     * Codifica el identificador en URL, exige lista de imágenes y propaga
     * errores HTTP o de estructura.
     */
    suspend fun subset(context: Context, group: String, id: String): RemoteSubsetManifest {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        SubsetLogic.migrateLegacySubsetCache(context.cacheDir, group, id)
        val key = manifestCacheKey(group, id)
        val entry = SubsetLogic.parseCache(context.engineStore.data.first()[key])
        val now = System.currentTimeMillis()
        if (SubsetLogic.manifestFresh(entry, now, MANIFEST_TTL_MS)) return parseManifest(id, entry!!.payload)
        val encoded = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
        val builder = Request.Builder().url("$SERVER/subsets/$group/$encoded")
        entry?.etag?.let { builder.header("If-None-Match", it) }
        val request = builder.get().build()
        http.newCall(request).execute().use { response ->
            if (response.code == 304 && entry != null) {
                context.engineStore.edit { it[key] = SubsetLogic.cacheJson(now, entry.etag, entry.payload) }
                return parseManifest(id, entry.payload)
            }
            if (!response.isSuccessful) error("No se pudo cargar $id (${response.code}).")
            val body = response.body?.string() ?: error("Respuesta vacía del servidor.")
            val manifest = parseManifest(id, body)
            context.engineStore.edit { it[key] = SubsetLogic.cacheJson(now, response.header("ETag"), body) }
            return manifest
        }
    }

    /** Migra caché y file:// URIs de un evento pendiente del layout plano al del grupo. */
    suspend fun migratePendingSubsetCache(context: Context, event: JSONObject): Boolean {
        val subsetId = event.optString("subsetId").takeIf { it.isNotBlank() && it != "null" } ?: return false
        val eventGroup = event.optString("group").takeIf { it == "EXPERIMENTAL" || it == "CONTROL" }
        val group = eventGroup ?: SubsetLogic.groupForSubsetId(subsetId) ?: return false
        val moved = SubsetLogic.migrateLegacySubsetCache(context.cacheDir, group, subsetId)
        val historyId = event.optLong("id")
        if (historyId > 0) mutateSubset(context, historyId) { storedEvent ->
            val images = storedEvent.optJSONArray("images") ?: return@mutateSubset
            for (index in 0 until images.length()) {
                val image = images.getJSONObject(index)
                val rawUri = image.optString("uri").takeIf { it.isNotBlank() && it != "null" } ?: continue
                val uri = runCatching { Uri.parse(rawUri) }.getOrNull() ?: continue
                if (uri.scheme != "file") continue
                val uriPath = uri.path ?: continue
                val relocated = runCatching {
                    SubsetLogic.resolveMigratedCacheFile(context.cacheDir, group, subsetId, uriPath)
                }.getOrNull() ?: continue
                image.put("uri", Uri.fromFile(relocated).toString())
            }
        }
        return moved
    }

    private fun parseManifest(id: String, body: String): RemoteSubsetManifest {
        val json = JSONObject(body)
        require(json.optString("id") == id) { "El manifiesto no es válido." }
        val array = json.optJSONArray("images") ?: error("El manifiesto no es válido.")
        return RemoteSubsetManifest(id, (0 until array.length()).map { i ->
            val image = array.getJSONObject(i)
            RemoteSubsetImage(image.getString("name"), image.getString("downloadUrl"))
        })
    }

    private fun imageSha256(file: File): String = file.inputStream().buffered().use { input ->
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        while (true) { val read = input.read(buffer); if (read < 0) break; digest.update(buffer, 0, read) }
        digest.digest().joinToString("") { "%02x".format(it) }
    }

    fun cachedPrediction(file: File): Prediction? {
        val sidecar = File(file.path + ".json")
        if (!file.isFile || !sidecar.isFile) return null
        return runCatching {
            val json = JSONObject(sidecar.readText())
            val entry = SubsetLogic.InferenceCache(json.getLong("size"), json.getString("sha256"),
                json.getString("verdict"), json.getDouble("bcc"), json.getDouble("noBcc"))
            if (!SubsetLogic.inferenceCacheMatches(entry, file.length(), imageSha256(file))) null
            else Prediction(if (entry.bcc >= entry.noBcc) "BCC" else "NO_BCC", maxOf(entry.bcc, entry.noBcc), entry.bcc, entry.noBcc)
        }.getOrNull()
    }

    fun savePrediction(file: File, prediction: Prediction) {
        JSONObject().put("size", file.length()).put("sha256", imageSha256(file)).put("verdict", prediction.verdict)
            .put("bcc", prediction.bcc).put("noBcc", prediction.noBcc).also { File(file.path + ".json").writeText(it.toString()) }
    }

    /**
     * Descarga una imagen de subconjunto a un archivo temporal de caché.
     * Calcula destino mediante nombre saneado, exige HTTP exitoso y cuerpo
     * disponible, copia en streaming y devuelve el archivo. Una descarga fallida
     * puede dejar un archivo parcial que será sobrescrito en el siguiente intento.
     */
    fun downloadSubsetImage(context: Context, group: String, subsetId: String, index: Int, name: String, downloadUrl: String): File {
        val file = subsetImageFile(context, group, subsetId, index, name)
        if (file.isFile && file.length() > 0) return file
        val url = "$SERVER${if (downloadUrl.startsWith("/")) "" else "/"}$downloadUrl"
        http.newCall(Request.Builder().url(url).get().build()).execute().use { response ->
            if (!response.isSuccessful) error("Descarga fallida (${response.code}).")
            val body = response.body ?: error("El servidor respondió sin imagen.")
            file.outputStream().buffered().use { output -> body.byteStream().use { input -> input.copyTo(output) } }
        }
        return file
    }

    /**
     * Construye ruta de caché confinada a la carpeta del subconjunto.
     * Sustituye caracteres no permitidos en ID/nombre y verifica el padre
     * canónico para evitar traversal; el archivo puede no existir todavía.
     */
    fun subsetImageFile(context: Context, group: String, subsetId: String, index: Int, name: String): File {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        SubsetLogic.migrateLegacySubsetCache(context.cacheDir, group, subsetId)
        val groupDirectory = group.lowercase()
        val subsetDirectory = File(context.cacheDir, "subsets/$groupDirectory/${subsetId.replace(Regex("[^a-zA-Z0-9._-]"), "_")}").apply { mkdirs() }
        val safeName = name.substringAfterLast('/').replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "image" }
        val file = File(subsetDirectory, "$index-$safeName")
        require(file.canonicalFile.parentFile == subsetDirectory.canonicalFile) { "Nombre de imagen no válido." }
        return file
    }

    /**
     * Envía selecciones profesionales y versiones al endpoint de validación remota.
     * Devuelve estado, detalle y métricas cuando son interpretables; no convierte
     * códigos HTTP en excepción funcional, para que el llamador gestione 409,
     * 400 y otros estados. Errores de conexión sí se propagan.
     */
    fun submitSubsetValidation(group: String, id: String, selections: Map<String, String>, appVersion: String, consentVersion: String): SubsetValidationResponse {
        require(group == "EXPERIMENTAL" || group == "CONTROL")
        val encoded = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
        val selectionJson = JSONObject().apply { selections.forEach { (name, diagnosis) -> put(name, diagnosis) } }
        val payload = JSONObject()
            .put("selections", selectionJson)
            .put("appVersion", appVersion)
            .put("consentVersion", consentVersion)
            .toString()
            .toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url("$SERVER/subsets/$group/$encoded/validations").post(payload).build()
        http.newCall(request).execute().use { response ->
            val json = runCatching { JSONObject(response.body?.string() ?: "{}") }.getOrDefault(JSONObject())
            val raw = json.optJSONObject("metrics")
            val metrics = raw?.let {
                SubsetMetrics(it.optInt("tp"), it.optInt("tn"), it.optInt("fp"), it.optInt("fn"),
                    it.optDouble("ta"), it.optInt("nfs"), it.optDouble("peo"))
            }
            return SubsetValidationResponse(response.code, json.optString("detail").takeIf { it.isNotBlank() }, metrics)
        }
    }

    /**
     * Consulta versión más reciente y delega su descarga al overload que valida el artefacto.
     * El callback recibe bytes leídos y tamaño opcional; la consulta síncrona de
     * metadatos debe ejecutarse fuera del hilo de interfaz.
     */
    suspend fun download(context: Context, progress: (Long, Long?) -> Unit): InstalledModel = download(context, latest(), progress)

    /**
     * Descarga, reanuda y verifica un modelo antes de activarlo en el dispositivo.
     * Realiza hasta tres intentos de E/S, usa Range si hay parcial, comprueba
     * tamaño/hash disponibles, renombra de forma atómica, carga ONNX y actualiza
     * DataStore solo tras éxito. Los parciales se conservan tras fallos de E/S
     * intermedios y se eliminan ante fallo final o error no reintentable; el
     * modelo anterior se elimina después de instalar el nuevo.
     */
    suspend fun download(context: Context, release: ModelRelease, progress: (Long, Long?) -> Unit): InstalledModel {
        
        require(release.path.isNotBlank()) { "El servidor no publicó una IA primaria válida." }
        val encoded = release.path.split('/').joinToString("/") { java.net.URLEncoder.encode(it, "UTF-8").replace("+", "%20") }
        val releaseKey = release.sha256?.take(12) ?: release.path.hashCode().toUInt().toString(16)
        val partial = File(context.filesDir, ".model-${release.version.replace(Regex("[^a-zA-Z0-9._-]"), "_")}-$releaseKey.download")
        val previousPath = context.engineStore.data.first()[MODEL_PATH]
        var failure: IOException? = null
        repeat(3) { attempt ->
            try {
                var existing = partial.length()
                val builder = Request.Builder().url("$SERVER/download/$encoded").get()
                if (existing > 0) builder.header("Range", "bytes=$existing-")
                http.newCall(builder.build()).execute().use { response ->
                    if (existing > 0 && response.code == 200) { partial.delete(); existing = 0 }
                    if (response.code !in listOf(200, 206)) error("Descarga fallida (HTTP ${response.code}).")
                    val body = response.body ?: error("El servidor respondió sin archivo.")
                    val total = release.size ?: body.contentLength().takeIf { it >= 0 }?.let { it + existing }
                    val digest = MessageDigest.getInstance("SHA-256")
                    if (existing > 0) partial.inputStream().buffered().use { input ->
                        val prefix = ByteArray(64 * 1024)
                        while (true) { val n = input.read(prefix); if (n < 0) break; digest.update(prefix, 0, n) }
                    }
                    var read = existing
                    var lastNotify = 0L
                    body.byteStream().use { input ->
                        partial.outputStream().buffered().use { output ->
                            val buffer = ByteArray(128 * 1024)
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                output.write(buffer, 0, count)
                                digest.update(buffer, 0, count)
                                read += count
                                val now = android.os.SystemClock.elapsedRealtime()
                                if (now - lastNotify >= 250) { progress(read, total); lastNotify = now }
                            }
                        }
                    }
                    progress(read, total)
                    if (release.size != null && partial.length() != release.size) { partial.delete(); error("La descarga no superó la verificación de tamaño; no se instaló nada.") }
                    val actual = digest.digest().joinToString("") { "%02x".format(it) }
                    if (release.sha256 != null && !actual.equals(release.sha256, true)) { partial.delete(); error("La descarga no superó la verificación SHA-256; no se instaló nada.") }
                    val active = File(context.filesDir, "model-${release.version.replace(Regex("[^a-zA-Z0-9._-]"), "_")}-${actual.take(12)}-${System.currentTimeMillis()}.onnx")
                    if (!partial.renameTo(active)) { partial.delete(); error("No se pudo instalar la IA de forma atómica.") }
                    try {
                        load(active.absolutePath)
                    } catch (e: Exception) { active.delete(); throw e }
                    context.engineStore.edit {
                        it[MODEL_PATH] = active.absolutePath
                        it[MODEL_VERSION] = release.version
                        it[MODEL_SHA] = actual
                        it[MODEL_SIZE] = active.length().toString()
                    }
                    if (previousPath != null && previousPath != active.absolutePath) File(previousPath).delete()
                    return InstalledModel(release.version, active.absolutePath, actual, active.length())
                }
            } catch (e: IOException) {
                failure = e
                if (attempt == 2) partial.delete()
            } catch (e: Exception) {
                partial.delete()
                throw e
            }
        }
        throw failure ?: IOException("No se pudo descargar la IA.")
    }

    /**
     * Verifica modelo instalado e intenta cargarlo en la sesión ONNX.
     * Devuelve false si no hay artefacto válido o si la sesión falla; el fallo
     * de carga se registra con ruta para diagnóstico.
     */
    suspend fun loadInstalled(context: Context): Boolean {
        val model = installed(context) ?: return false
        return try { load(model.path); true } catch (e: Exception) { Log.e("Dermica", "ONNX etapa=load path=${model.path}", e); false }
    }

    /**
     * Cierra la sesión activa, elimina el artefacto reconocido y borra preferencias del modelo.
     * La ausencia de modelo no impide limpiar claves; errores de DataStore se
     * propagan y la eliminación del archivo se intenta sin resultado verificable.
     */
    suspend fun deleteInstalled(context: Context) {
        val model = installed(context)
        session?.close()
        session = null
        if (model != null) File(model.path).delete()
        context.engineStore.edit { it.remove(MODEL_PATH); it.remove(MODEL_VERSION); it.remove(MODEL_SHA); it.remove(MODEL_SIZE) }
    }

    /**
     * Inserta al inicio del historial un resultado individual o un fallo inválido.
     * El ID y fecha usan milisegundos actuales; la mutación se realiza dentro de
     * DataStore. Un resultado nulo se representa como INVALID con confianza y
     * probabilidad cero, y el mensaje solo se guarda si se proporciona.
     */
    suspend fun addImageHistory(context: Context, name: String?, uri: String?, prediction: Prediction?, error: String?) {
        context.engineStore.edit { prefs ->
            val items = org.json.JSONArray(prefs[HISTORY] ?: "[]")
            val now = System.currentTimeMillis()
            val item = JSONObject().put("kind", "image").put("id", now).put("createdAt", now)
                .put("imageName", name ?: JSONObject.NULL).put("imageUri", uri ?: JSONObject.NULL)
                .put("verdict", prediction?.verdict ?: "INVALID")
                .put("confidence", prediction?.confidence ?: JSONObject.NULL)
                .put("rawProbability", prediction?.bcc ?: JSONObject.NULL)
                .put("noBccProbability", prediction?.noBcc ?: JSONObject.NULL)
            if (error != null) item.put("error", error)
            val next = org.json.JSONArray().put(item)
            for (i in 0 until items.length()) next.put(items.getJSONObject(i))
            prefs[HISTORY] = next.toString()
        }
    }

    /**
     * Lee el historial JSON sin validar individualmente sus elementos.
     * Si falta la clave devuelve array vacío; JSON persistido corrupto puede
     * lanzar al construir JSONArray.
     */
    suspend fun getHistory(context: Context): org.json.JSONArray =
        org.json.JSONArray(context.engineStore.data.first()[HISTORY] ?: "[]")

    /**
     * Filtra una entrada por ID y persiste el resto del historial en DataStore.
     * Conserva el orden de elementos restantes y elimina IDs duplicados iguales
     * al objetivo; el JSON corrupto no se repara automáticamente.
     */
    suspend fun deleteHistoryEntry(context: Context, id: Long) {
        context.engineStore.edit { prefs ->
            val old = org.json.JSONArray(prefs[HISTORY] ?: "[]")
            val ids = (0 until old.length()).map { old.getJSONObject(it).optLong("id") }
            val retainedIds = SubsetLogic.historyIdsAfterDeletion(ids, id).toSet()
            val next = org.json.JSONArray()
            for (i in 0 until old.length()) {
                val item = old.getJSONObject(i)
                if (item.optLong("id") in retainedIds) next.put(item)
            }
            prefs[HISTORY] = next.toString()
        }
    }

    /**
     * Reemplaza el historial persistido por un array JSON vacío.
     * No borra imágenes cacheadas ni datos remotos.
     */
    suspend fun clearHistory(context: Context) {
        context.engineStore.edit { it[HISTORY] = "[]" }
    }

    /**
     * Persiste evento pendiente con predicciones y diagnósticos de imágenes del lote.
     * Cuenta exclusiones y fallos IA, inicia los juicios profesionales sin
     * selección y devuelve el ID temporal. Las imágenes se guardan en el evento
     * y el historial previo conserva su orden después del nuevo elemento.
     */
    suspend fun createPendingSubset(context: Context, folderLabel: String, images: List<SubsetImage>, subsetId: String? = null, group: String? = null): Long {
        val id = System.currentTimeMillis()
        val now = id
        val imageArray = org.json.JSONArray()
        images.forEach { image ->
            imageArray.put(JSONObject().put("id", image.id).put("name", image.name).put("uri", image.uri)
                .put("modelDiagnosis", image.modelDiagnosis ?: JSONObject.NULL)
                .put("rawProbability", image.rawProbability ?: JSONObject.NULL)
                .put("noBccProbability", image.noBccProbability ?: JSONObject.NULL)
                .put("officialDiagnosis", image.officialDiagnosis ?: JSONObject.NULL)
                .put("doctorDiagnosis", JSONObject.NULL).put("error", image.error ?: JSONObject.NULL))
        }
        val event = JSONObject().put("kind", "subset").put("id", id).put("createdAt", now)
            .put("folderLabel", folderLabel).put("status", "PENDING").put("images", imageArray)
            .put("imageCount", images.size).put("excludedCount", if (subsetId != null) 0 else images.count { it.officialDiagnosis == null })
            .put("modelFailures", if (group == "CONTROL") 0 else images.count { it.modelDiagnosis == null })
        if (subsetId != null) event.put("subsetId", subsetId)
        if (group != null) event.put("group", group)
        context.engineStore.edit { prefs ->
            val old = org.json.JSONArray(prefs[HISTORY] ?: "[]")
            val next = org.json.JSONArray().put(event)
            for (i in 0 until old.length()) next.put(old.getJSONObject(i))
            prefs[HISTORY] = next.toString()
        }
        return id
    }

    /** Borra caché agrupada y plana tras cerrar una validación, incluso si falta el grupo. */
    private fun deleteSubsetCache(context: Context, event: JSONObject) {
        val subsetId = event.optString("subsetId").takeIf { it.isNotBlank() && it != "null" } ?: return
        SubsetLogic.deleteSubsetCache(context.cacheDir, event.optString("group"), subsetId)
    }

    /**
     * Marca un evento local como validado tras una respuesta remota y aplica métricas recibidas.
     * Las selecciones se emparejan por nombre; métricas nulas dejan los conteos
     * previos intactos. Si el evento no existe, la transformación no produce
     * error y no se crea una entrada nueva.
     */
    suspend fun markRemoteSubsetValidated(context: Context, historyId: Long, selections: Map<String, String>, metrics: SubsetMetrics?) {
        mutateSubset(context, historyId) { event ->
            val images = event.optJSONArray("images") ?: org.json.JSONArray()
            for (i in 0 until images.length()) {
                val image = images.getJSONObject(i)
                selections[image.optString("name")]?.let { image.put("doctorDiagnosis", it) }
            }
            event.put("status", "VALIDATED")
            if (metrics != null) event.put("tp", metrics.tp).put("tn", metrics.tn).put("fp", metrics.fp).put("fn", metrics.fn)
                .put("ta", metrics.ta).put("nfs", metrics.nfs).put("peo", metrics.peo)
        }
        // El catálogo del grupo pasa a VALIDATED: invalida ambas cachés para que
        // la próxima consulta lo refleje sin esperar al TTL.
        context.engineStore.edit { prefs ->
            prefs.remove(catalogCacheKey("EXPERIMENTAL"))
            prefs.remove(catalogCacheKey("CONTROL"))
        }
    }

    /**
     * Actualiza etiqueta profesional de una imagen elegible dentro del subset local.
     * Solo cambia el ID indicado y permite editar referencias locales o cualquier
     * imagen en un subset remoto. Un evento sin imágenes se ignora.
     */
    suspend fun updateDoctorDiagnosis(context: Context, historyId: Long, imageId: String, diagnosis: String?) {
        mutateSubset(context, historyId) { event ->
            val images = event.optJSONArray("images") ?: return@mutateSubset
            for (i in 0 until images.length()) {
                val image = images.getJSONObject(i)
                if (image.optString("id") == imageId && (!image.isNull("officialDiagnosis") || event.has("subsetId"))) {
                    image.put("doctorDiagnosis", diagnosis ?: JSONObject.NULL)
                }
            }
        }
    }

    /**
     * Comprueba en el historial que el subconjunto pueda validarse.
     * Requiere evento existente y lista de imágenes; la lógica permite omitir
     * imágenes sin referencia oficial y exige diagnóstico en las incluidas.
     */
    suspend fun canValidateSubset(context: Context, historyId: Long): Boolean {
        val event = subsetEvent(context, historyId) ?: return false
        val images = event.optJSONArray("images") ?: return false
        return SubsetLogic.canValidate((0 until images.length()).map { i ->
            val image = images.getJSONObject(i)
            MetricImage(image.optString("officialDiagnosis").takeUnless { it == "null" }, image.optString("doctorDiagnosis").takeUnless { it == "null" }, image.optString("modelDiagnosis").takeUnless { it == "null" })
        })
    }

    /**
     * Valida localmente evento pendiente y persiste métricas de acuerdo profesional.
     * Rechaza selección incompleta, calcula conteos contra referencia oficial y
     * registra exclusiones/fallos IA. Los casos sin referencia quedan fuera de
     * matriz; el resultado se devuelve además de guardarse.
     */
    suspend fun validatePendingSubset(context: Context, historyId: Long): SubsetMetrics {
        require(canValidateSubset(context, historyId)) { "Selecciona el diagnóstico del médico para todas las imágenes." }
        subsetEvent(context, historyId)?.let { deleteSubsetCache(context, it) }
        var metrics = SubsetMetrics(0, 0, 0, 0, 0.0, 0, 0.0)
        mutateSubset(context, historyId) { event ->
            val images = event.getJSONArray("images")
            metrics = SubsetLogic.metrics((0 until images.length()).map { i ->
                val image = images.getJSONObject(i)
                MetricImage(image.optString("officialDiagnosis").takeUnless { it == "null" }, image.optString("doctorDiagnosis").takeUnless { it == "null" }, image.optString("modelDiagnosis").takeUnless { it == "null" })
            })
            val tp = metrics.tp; val tn = metrics.tn; val fp = metrics.fp; val fn = metrics.fn
            event.put("status", "VALIDATED").put("imageCount", images.length())
                .put("excludedCount", (0 until images.length()).count { images.getJSONObject(it).isNull("officialDiagnosis") })
                .put("modelFailures", (0 until images.length()).count { images.getJSONObject(it).isNull("modelDiagnosis") })
                .put("tp", tp).put("tn", tn).put("fp", fp).put("fn", fn).put("ta", metrics.ta).put("nfs", metrics.nfs).put("peo", metrics.peo)
        }
        return metrics
    }

    /**
     * Busca un evento subset por ID en el historial y devuelve su objeto mutable.
     * Retorna null para ID ausente o tipo distinto; no persiste cambios por sí solo.
     */
    private suspend fun subsetEvent(context: Context, id: Long): JSONObject? {
        val array = getHistory(context)
        for (i in 0 until array.length()) {
            val event = array.getJSONObject(i)
            if (event.optLong("id") == id && event.optString("kind") == "subset") return event
        }
        return null
    }

    /**
     * Aplica una transformación al evento subset coincidente dentro de una edición DataStore.
     * Conserva otros eventos y el orden; si no hay coincidencia persiste una lista
     * equivalente. El callback opera sobre el JSONObject que luego se serializa.
     */
    private suspend fun mutateSubset(context: Context, id: Long, update: (JSONObject) -> Unit) {
        context.engineStore.edit { prefs ->
            val old = org.json.JSONArray(prefs[HISTORY] ?: "[]")
            val next = org.json.JSONArray()
            for (i in 0 until old.length()) {
                val event = old.getJSONObject(i)
                if (event.optLong("id") == id && event.optString("kind") == "subset") update(event)
                next.put(event)
            }
            prefs[HISTORY] = next.toString()
        }
    }

    /**
     * Guarda primero la encuesta pendiente, la envía y marca completado solo ante HTTP 201.
     * Los errores de red se convierten en IOException con mensaje de reintento;
     * cualquier otro HTTP no exitoso también falla, conservando la carga local.
     */
    suspend fun submitSurvey(context: Context, payload: JSONObject) {
        context.engineStore.edit { it[SURVEY_PENDING] = payload.toString() }
        val body = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url("$SERVER/survey").post(body).build()
        try {
            http.newCall(request).execute().use { response ->
                if (response.code != 201) error("El servidor respondió con HTTP ${response.code}. La respuesta quedó guardada; reintenta el envío.")
            }
        } catch (e: IOException) {
            throw IOException("Sin conexión con el servidor. La respuesta quedó guardada; reintenta el envío.", e)
        }
        context.engineStore.edit { it[SURVEY_DONE] = "true"; it.remove(SURVEY_PENDING) }
    }

    /**
     * Indica si DataStore registra que la encuesta ya se completó correctamente.
     * Cualquier valor distinto de la cadena exacta true se considera pendiente.
     */
    suspend fun surveyCompleted(context: Context): Boolean = context.engineStore.data.first()[SURVEY_DONE] == "true"

    /**
     * Decodifica una encuesta pendiente y devuelve null si no existe o el JSON está corrupto.
     * No valida los campos internos del payload, solo que pueda representarse como JSONObject.
     */
    suspend fun pendingSurvey(context: Context): JSONObject? =
        context.engineStore.data.first()[SURVEY_PENDING]?.let { runCatching { JSONObject(it) }.getOrNull() }

    /**
     * Crea una sesión ONNX nueva y reemplaza de forma sincronizada la sesión activa.
     * Cierra la sesión anterior después de crear la nueva; si la creación falla,
     * la sesión anterior permanece abierta.
     */
    @Synchronized fun load(path: String) {
        val options = OrtSession.SessionOptions().apply { setIntraOpNumThreads(1); setInterOpNumThreads(1) }
        val created = env.createSession(path, options)
        session?.close()
        session = created
    }

    /**
     * Decodifica imagen desde URI, la normaliza a 224×224 y ejecuta inferencia ONNX.
     * Requiere sesión ya cargada y URI legible; usa muestreo para limitar memoria,
     * prepara tensor NCHW FP16 y softmax estable. Clasifica por la probabilidad mayor.
     * Los fallos de decodificación/preprocesamiento/inferencia se registran y
     * propagan; el bitmap escalado se libera en finally.
     */
    fun predict(context: Context, uri: Uri): Prediction {
        
        val current = session ?: error("La IA ONNX todavía no está cargada.")
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "La imagen no pudo decodificarse." }
        val bitmap = context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 })
        } ?: error("No se pudo abrir o decodificar la imagen.")
        val scaled = Bitmap.createScaledBitmap(bitmap, 224, 224, true)
        if (scaled !== bitmap) bitmap.recycle()
        try {
            val input = packImage(scaled)
            val inputCheck = input.duplicate().order(input.order())
            val firstHalves = (0 until 8).joinToString(",") { inputCheck.getShort(it * 2).toUShort().toString(16) }
            Log.i("DermicaONNX", "image=${uri.lastPathSegment} etapa=input bytes=${input.remaining()} fp16=$firstHalves")
            val name = current.inputNames.firstOrNull() ?: "input"
            OnnxTensor.createTensor(env, input, longArrayOf(1, 3, 224, 224), OnnxJavaType.FLOAT16).use { tensor ->
                current.run(mapOf(name to tensor)).use { result ->
                    val output = result[0] as? OnnxTensor ?: error("La salida `logits` no está presente en la IA.")
                    val values = output.floatBuffer
                    require(values.remaining() >= 2) { "Se esperaban 2 logits; recibido ${values.remaining()}." }
                    val first = values.get()
                    val second = values.get()
                    val max = maxOf(first, second)
                    val e0 = kotlin.math.exp((first - max).toDouble())
                    val e1 = kotlin.math.exp((second - max).toDouble())
                    val bcc = e0 / (e0 + e1)
                    Log.i("DermicaONNX", "image=${uri.lastPathSegment} logitBCC=$first logitNoBCC=$second pBCC=$bcc")
                    val noBcc = e1 / (e0 + e1)
                    return Prediction(if (bcc >= noBcc) "BCC" else "NO_BCC", maxOf(bcc, noBcc), bcc, noBcc)
                }
            }
        } catch (e: Exception) {
            Log.e("Dermica", "ONNX etapa=preprocess/inference uri=$uri", e)
            throw e
        } finally { scaled.recycle() }
    }

    /**
     * Empaqueta bitmap RGB normalizado como tensor directo binary16 en orden CHW.
     * Reescala a 224² si hace falta, aplica medias y desviaciones de ImageNet y
     * devuelve ByteBuffer nativo rebobinado. Libera solo el bitmap temporal que
     * crea, nunca el objeto recibido.
     */
    internal fun packImage(bitmap: Bitmap): ByteBuffer {
        
        val image = if (bitmap.width == 224 && bitmap.height == 224) bitmap else Bitmap.createScaledBitmap(bitmap, 224, 224, true)
        val pixels = IntArray(224 * 224)
        image.getPixels(pixels, 0, 224, 0, 0, 224, 224)
        if (image !== bitmap) image.recycle()
        val output = ByteBuffer.allocateDirect(224 * 224 * 3 * 2).order(ByteOrder.nativeOrder())
        val means = floatArrayOf(.485f, .456f, .406f)
        val stds = floatArrayOf(.229f, .224f, .225f)
        for (channel in 0..2) for (pixel in pixels) {
            val v = ((pixel shr (16 - channel * 8)) and 255) / 255f
            output.putShort(HalfPrecision.floatToHalf((v - means[channel]) / stds[channel]))
        }
        output.rewind()
        return output
    }

}

/**
 * Contiene conversión de punto flotante de 32 a 16 bits usada al preparar
 * entradas de ONNX. Mantiene la representación binary16 como Short para
 * escribir los bits directamente en un ByteBuffer nativo.
 */
object HalfPrecision {
    /**
     * Convierte Float IEEE 754 a palabra binary16 con redondeo de mantisa.
     * Maneja subnormales y saturación a infinito/NaN según el patrón de entrada;
     * devuelve bits en Short y los llamadores deben tratarlo como no signado.
     */
    fun floatToHalf(value: Float): Short {
        val bits = java.lang.Float.floatToIntBits(value)
        val sign = (bits ushr 16) and 0x8000
        var exponent = ((bits ushr 23) and 0xff) - 127 + 15
        var mantissa = bits and 0x7fffff
        val half = when {
            exponent <= 0 -> {
                if (exponent < -10) sign
                else { mantissa = (mantissa or 0x800000) shr (1 - exponent); sign or ((mantissa + 0x1000) shr 13) }
            }
            exponent >= 31 -> sign or 0x7c00 or if (mantissa == 0) 0 else 0x0200
            else -> sign or (exponent shl 10) or ((mantissa + 0x1000) shr 13)
        }
        return half.toShort()
    }
}
