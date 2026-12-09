package com.dermica.kotlin


import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.setContent
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.window.Dialog
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.ensureActive

private val Context.dataStore by preferencesDataStore(name = "dermica_preferences")
private const val CONSENT_VERSION = "formal-2026-12-08-v1"
private val teal = Color(0xFF0F766E)
private val surface = Color(0xFFF8FAFC)
private val ink = Color(0xFF0F172A)
private val muted = Color(0xFF475569)
private val outline = Color(0xFFCBD5E1)
private val red = Color(0xFFB91C1C)
private val cardWhite = Color.White

/**
 * Actividad única que instala el contenido Compose de Dermica en la ventana Android.
 * No conserva estado funcional de la aplicación: únicamente configura el tema,
 * el modo edge-to-edge y el contraste de las barras del sistema según el tema
 * oscuro, delegando el consentimiento, la navegación y los datos al composable raíz.
 */
class MainActivity : ComponentActivity() {
    /**
     * Configura la ventana edge-to-edge y crea la interfaz Compose con tema adaptado al sistema.
     * Ajusta los iconos de barras de estado/navegación según modo claro u oscuro y
     * monta Dermica como contenido principal. La lógica de consentimiento y
     * estado de la aplicación pertenece al composable raíz.
     */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val dark = androidx.compose.foundation.isSystemInDarkTheme()
            val colors = if (dark) darkColorScheme(primary = Color(0xFF14B8A6), background = Color(0xFF0F172A), surface = Color(0xFF1E293B), onSurface = Color(0xFFE2E8F0)) else lightColorScheme(primary = teal, background = surface, surface = cardWhite, onSurface = ink)
            val view = LocalView.current
            if (!view.isInEditMode) {
                SideEffect {
                    val controller = WindowCompat.getInsetsController(window, view)
                    controller.isAppearanceLightStatusBars = !dark
                    controller.isAppearanceLightNavigationBars = !dark
                }
            }
            MaterialTheme(colorScheme = colors) { Dermica(this) }
        }
    }
}

/**
 * Orquesta estado, ciclo de consentimiento, navegación y flujos de la aplicación Android.
 * Mantiene memoria de pantalla en Compose, carga almacenamiento/modelo al iniciar,
 * y delega operaciones de red e inferencia al NativeEngine mediante coroutines.
 * Los errores de galería, catálogo y envío se reflejan en estado; los callbacks
 * locales coordinan selección, validación, encuesta e historial.
 */
@Composable private fun Dermica(activity: MainActivity) {
    
    val scope = rememberCoroutineScope()
    val backStack = remember { mutableStateListOf("Home") }
    val page = backStack.last()
    var modelStatus by remember { mutableStateOf("NO_MODEL") }
    var installedModel by remember { mutableStateOf<InstalledModel?>(null) }
    var progress by remember { mutableStateOf<Pair<Long, Long?>?>(null) }
    var releaseMessage by remember { mutableStateOf("") }
    var resultUri by remember { mutableStateOf<Uri?>(null) }
    var resultName by remember { mutableStateOf("") }
    var resultPrediction by remember { mutableStateOf<Prediction?>(null) }
    var validationId by remember { mutableStateOf<Long?>(null) }
    var triggerType by remember { mutableStateOf("image") }
    var surveyDestination by remember { mutableStateOf("Result") }
    var surveyError by remember { mutableStateOf("") }
    var history by remember { mutableStateOf(org.json.JSONArray()) }
    var experimentalCatalog by remember { mutableStateOf<List<RemoteSubset>>(emptyList()) }
    var controlCatalog by remember { mutableStateOf<List<RemoteSubset>>(emptyList()) }
    var catalogLoading by remember { mutableStateOf(false) }
    var catalogError by remember { mutableStateOf("") }
    var openingSubset by remember { mutableStateOf<String?>(null) }
    var validationMessage by remember { mutableStateOf("") }
    /**
     * Solicita el catálogo fuera del hilo UI y actualiza carga/error de forma ordenada.
     * Una excepción deja el catálogo previo intacto y registra mensaje para mostrar;
     * finally desactiva siempre el indicador de carga.
     */
    fun refreshCatalogs(force: Boolean = false) {
        scope.launch {
            catalogLoading = true; catalogError = ""
            try {
                val (experimental, control) = withContext(Dispatchers.IO) {
                    runCatching { NativeEngine.subsets(activity, "EXPERIMENTAL", force) } to runCatching { NativeEngine.subsets(activity, "CONTROL", force) }
                }
                experimentalCatalog = experimental.getOrDefault(emptyList())
                controlCatalog = control.getOrDefault(emptyList())
                if (experimental.isFailure && control.isFailure) catalogError = "No se pudieron cargar los catálogos."
            }
            catch (e: Exception) { catalogError = e.message ?: "No se pudo cargar el catálogo." }
            finally { catalogLoading = false }
        }
    }
    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            runCatching { activity.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            modelStatus = "CHECKING"
            resultUri = uri
            resultName = uri.lastPathSegment ?: "Imagen seleccionada"
            try {
                val prediction = withContext(Dispatchers.IO) { NativeEngine.predict(activity, uri) }
                resultPrediction = prediction
                NativeEngine.addImageHistory(activity, resultName, uri.toString(), prediction, null)
                history = NativeEngine.getHistory(activity)
                if (!NativeEngine.surveyCompleted(activity)) { triggerType = "image"; surveyDestination = "Result"; backStack.add("Survey") } else backStack.add("Result")
            } catch (e: Exception) {
                NativeEngine.addImageHistory(activity, resultName, uri.toString(), null, e.message ?: "No se pudo procesar la imagen.")
                history = NativeEngine.getHistory(activity)
                releaseMessage = e.message ?: "No se pudo procesar la imagen."
            } finally { modelStatus = if (installedModel == null) "NO_MODEL" else "READY" }
        }
    }
    /**
     * Cambia la pila de rutas, reiniciándola para destinos de navegación principal.
     * Las rutas secundarias se apilan y al abrir subconjuntos refrescan el catálogo;
     * no valida el texto de ruta, por lo que sus llamadores usan nombres conocidos.
     */
    fun navigate(route: String) {
        if (route in listOf("Home", "History", "Settings")) { backStack.clear(); backStack.add(route) }
        else { backStack.add(route); if (route == "Subset") { experimentalCatalog = emptyList(); controlCatalog = emptyList(); refreshCatalogs() } }
    }
    /**
     * Comprueba servidor y versión remota antes de descargar/instalar el modelo.
     * Evita transferencia si coincide versión local, publica progreso y conserva
     * estado READY ante error cuando ya existía un modelo; si no, marca FAILED.
     */
    fun downloadModel() {
        scope.launch {
            releaseMessage = ""; modelStatus = "CHECKING"
            try {
                val latest = withContext(Dispatchers.IO) { NativeEngine.health(); NativeEngine.latest() }
                if (installedModel?.version == latest.version) {
                    releaseMessage = "Ya tienes la última versión (${latest.version})."; modelStatus = "READY"; return@launch
                }
                modelStatus = "DOWNLOADING"
                val installed = withContext(Dispatchers.IO) { NativeEngine.download(activity, latest) { read, total -> scope.launch { progress = read to total } } }
                installedModel = installed; modelStatus = "READY"; progress = null
                releaseMessage = "IA actualizada a la versión ${installed.version}. Ya está lista para usar."
            } catch (e: Exception) {
                modelStatus = if (installedModel == null) "FAILED" else "READY"; progress = null
                releaseMessage = e.message ?: "Sin conexión con el servidor."
            }
        }
    }
    androidx.activity.compose.BackHandler(enabled = backStack.size > 1) { backStack.removeAt(backStack.lastIndex) }
    var accepted by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(Unit) {
        accepted = activity.dataStore.data.first()[stringPreferencesKey("consent_version")] == CONSENT_VERSION
        if (accepted == false) { backStack.clear(); backStack.add("Consent") }
        val loaded = withContext(Dispatchers.IO) { NativeEngine.installed(activity) }
        installedModel = loaded
        modelStatus = if (loaded != null) "CHECKING" else "NO_MODEL"
        if (loaded != null) modelStatus = if (withContext(Dispatchers.IO) { NativeEngine.loadInstalled(activity) }) "READY" else "FAILED"
        history = NativeEngine.getHistory(activity)
    }
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    val c = if (dark) Colors(Color(0xFF14B8A6), Color(0xFF04211E), Color(0xFF0F172A), Color(0xFFE2E8F0), Color(0xFF94A3B8), Color(0xFFF87171), Color(0xFF1E293B), Color(0xFF475569), Color(0xFF94A3B8), Color(0xFF5EEAD4)) else Colors(teal, Color.White, surface, ink, muted, red, cardWhite, outline, Color(0xFF64748B), teal)
    if (accepted == null) return
    when (page) {
        "Consent" -> ConsentPage(c, activity) {
            scope.launch { activity.dataStore.edit { it[stringPreferencesKey("consent_version")] = CONSENT_VERSION }; accepted = true; backStack.clear(); backStack.add("Home") }
        }
        else -> Scaffold(
            contentWindowInsets = WindowInsets.safeDrawing,
            containerColor = c.surface,
            bottomBar = { if (page in listOf("Home", "History", "Settings")) RootBar(c, page) { navigate(it) } }
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding)) {
                when (page) {
                    "Home" -> HomePage(c, modelStatus, installedModel) { if (it == "PickImage") { if (modelStatus == "READY") imagePicker.launch(arrayOf("image/*")) } else navigate(it) }
                    "History" -> HistoryPage(c, history,
                        onResume = { validationId = it; navigate("Validation") },
                        onDoctor = { historyId, imageId, diagnosis ->
                            scope.launch { NativeEngine.updateDoctorDiagnosis(activity, historyId, imageId, diagnosis); history = NativeEngine.getHistory(activity) }
                        },
                        onValidate = { historyId ->
                            scope.launch {
                                val event = (0 until history.length()).map { history.getJSONObject(it) }.firstOrNull { it.optLong("id") == historyId }
                                if (event?.has("subsetId") == true) {
                                    validationId = historyId
                                    navigate("Validation")
                                } else {
                                    NativeEngine.validatePendingSubset(activity, historyId)
                                    history = NativeEngine.getHistory(activity)
                                    if (!NativeEngine.surveyCompleted(activity)) { triggerType = "subset"; surveyDestination = "SubsetResult"; navigate("Survey") }
                                    else navigate("SubsetResult")
                                }
                            }
                        },
                        onDeleteEntry = { id -> scope.launch { NativeEngine.deleteHistoryEntry(activity, id); history = NativeEngine.getHistory(activity) } },
                        onDeleteAll = { scope.launch { NativeEngine.clearHistory(activity); history = NativeEngine.getHistory(activity) } })
                    "Settings" -> SettingsPage(c, activity, modelStatus, installedModel, progress, releaseMessage,
                        onDownload = { downloadModel() },
                        onDelete = {
                            scope.launch { withContext(Dispatchers.IO) { NativeEngine.deleteInstalled(activity) }; installedModel = null; modelStatus = "NO_MODEL" }
                        },
                        onHome = { navigate("Home") })
                    "Result" -> ResultPage(c, resultName, resultUri, resultPrediction) { navigate(it) }
                    "Subset" -> SubsetPage(c, modelStatus, experimentalCatalog, controlCatalog, catalogLoading, catalogError, openingSubset, history,
                        onRefresh = { refreshCatalogs(force = true) },
                        onDownload = { downloadModel() },
                        onOpen = { subset ->
                            if (subset.status == "AVAILABLE" && openingSubset == null) scope.launch {
                                openingSubset = subset.id; catalogError = ""
                                 try {
                                     val pending = (0 until history.length()).map { history.getJSONObject(it) }.firstOrNull {
                                         it.optString("kind") == "subset" && it.optString("status") == "PENDING" &&
                                             it.optString("subsetId") == subset.id &&
                                             (it.optString("group").takeIf { group -> group == "EXPERIMENTAL" || group == "CONTROL" }
                                                 ?: SubsetLogic.groupForSubsetId(it.optString("subsetId"))) == subset.group
                                     }
                                     if (pending != null) {
                                         withContext(Dispatchers.IO) { NativeEngine.migratePendingSubsetCache(activity, pending) }
                                         history = NativeEngine.getHistory(activity)
                                         validationId = pending.optLong("id")
                                         navigate("Validation")
                                         return@launch
                                     }
                                     val group = subset.group
                                      val manifest = withContext(Dispatchers.IO) { NativeEngine.subset(activity, group, subset.id) }
                                     if (group == "EXPERIMENTAL" && modelStatus != "READY") error("Descarga la IA antes de iniciar la validación.")
                                    val images = mutableListOf<SubsetImage>()
                                    manifest.images.forEachIndexed { index, image ->
                                        var imageUri = ""
                                        try {
                                            val file = withContext(Dispatchers.IO) {
                                                NativeEngine.subsetImageFile(activity, group, subset.id, index, image.name)
                                            }
                                            imageUri = Uri.fromFile(file).toString()
                                            val downloaded = withContext(Dispatchers.IO) {
                                                NativeEngine.downloadSubsetImage(activity, group, subset.id, index, image.name, image.downloadUrl)
                                            }
                                             if (group == "CONTROL") {
                                                 images += SubsetImage("${subset.id}:$index:${image.name}", image.name, imageUri, null, null)
                                             } else {
                                                  val prediction = withContext(Dispatchers.IO) {
                                                      NativeEngine.cachedPrediction(downloaded) ?: NativeEngine.predict(activity, Uri.fromFile(downloaded)).also { NativeEngine.savePrediction(downloaded, it) }
                                                  }
                                                 images += SubsetImage("${subset.id}:$index:${image.name}", image.name, imageUri,
                                                     prediction.verdict, null, rawProbability = prediction.bcc, noBccProbability = prediction.noBcc)
                                             }
                                        } catch (e: Exception) {
                                            images += SubsetImage("${subset.id}:$index:${image.name}", image.name, imageUri,
                                                null, null, error = e.message ?: "No se pudo procesar la imagen.")
                                        }
                                    }
                                     validationId = NativeEngine.createPendingSubset(activity, subset.id, images, subset.id, group)
                                    history = NativeEngine.getHistory(activity)
                                    navigate("Validation")
                                } catch (e: Exception) { catalogError = e.message ?: "No se pudo abrir el subconjunto." }
                                finally { openingSubset = null }
                            }
                        },
                        onBack = { backStack.removeAt(backStack.lastIndex) })
                    "Validation" -> {
                        val selected = org.json.JSONArray()
                        for (i in 0 until history.length()) if (history.getJSONObject(i).optLong("id") == validationId) selected.put(history.getJSONObject(i))
                        HistoryPage(c, selected,
                            onResume = {},
                            onDoctor = { historyId, imageId, diagnosis ->
                                validationMessage = ""
                                scope.launch { NativeEngine.updateDoctorDiagnosis(activity, historyId, imageId, diagnosis); history = NativeEngine.getHistory(activity) }
                            },
                            onValidate = { historyId -> scope.launch {
                                validationMessage = ""
                                val event = (0 until history.length()).map { history.getJSONObject(it) }
                                    .firstOrNull { it.optLong("id") == historyId }
                                if (event?.has("subsetId") == true) {
                                    try {
                                        val images = event.optJSONArray("images") ?: org.json.JSONArray()
                                        val selections = SubsetLogic.normalizeSelections((0 until images.length()).map { i ->
                                            val image = images.getJSONObject(i)
                                            image.optString("name") to image.optString("doctorDiagnosis").takeUnless { it == "null" }
                                        })
                                        val subsetId = event.getString("subsetId")
                                        val group = event.optString("group").takeIf { it == "EXPERIMENTAL" || it == "CONTROL" }
                                            ?: SubsetLogic.groupForSubsetId(subsetId)
                                            ?: error("No se pudo determinar el grupo de este subconjunto histórico.")
                                        val response = withContext(Dispatchers.IO) {
                                            NativeEngine.submitSubsetValidation(group, subsetId, selections, BuildConfig.VERSION_NAME, CONSENT_VERSION)
                                        }
                                        if (response.status == 400) error("La selección no cubre correctamente todas las imágenes.")
                                        if (response.status != 201 && response.status != 409) error(response.detail ?: "No se pudo enviar la validación. Comprueba tu conexión.")
                                        if (response.status == 201 && response.metrics == null) error("El servidor no devolvió las métricas de validación.")
                                        NativeEngine.markRemoteSubsetValidated(activity, historyId, selections, response.metrics)
                                        history = NativeEngine.getHistory(activity)
                                        refreshCatalogs()
                                        if (response.status == 409) validationMessage = "Este subconjunto ya fue validado"
                                    } catch (e: Exception) {
                                        validationMessage = e.message ?: "No se pudo enviar la validación. Comprueba tu conexión."
                                    }
                                } else {
                                    NativeEngine.validatePendingSubset(activity, historyId)
                                    history = NativeEngine.getHistory(activity)
                                    if (!NativeEngine.surveyCompleted(activity)) { triggerType = "subset"; surveyDestination = "SubsetResult"; navigate("Survey") } else navigate("SubsetResult")
                                }
                            } },
                            title = "Validación del diagnóstico",
                            validationMessage = validationMessage)
                    }
                    "SubsetResult", "SubsetBatchResult" -> {
                        val latest = (0 until history.length()).map { history.getJSONObject(it) }.firstOrNull { it.has("tp") }
                        SubsetResultPage(c, page == "SubsetBatchResult", latest) { navigate(it) }
                    }
                    "Survey" -> SurveyPage(c, surveyError) { name, anonymous, scores ->
                        scope.launch {
                            surveyError = ""
                            val payload = org.json.JSONObject()
                                .put("name", if (anonymous) org.json.JSONObject.NULL else name.trim())
                                .put("anonymous", anonymous)
                                .put("scores", org.json.JSONArray(scores))
                                .put("triggerType", triggerType)
                                .put("appVersion", BuildConfig.VERSION_NAME)
                                .put("consentVersion", CONSENT_VERSION)
                            try {
                                withContext(Dispatchers.IO) { NativeEngine.submitSurvey(activity, payload) }
                                navigate(surveyDestination)
                            } catch (e: Exception) { surveyError = e.message ?: "No se pudo enviar la encuesta." }
                        }
                    }
                    else -> HomePage(c, modelStatus, installedModel) { navigate(it) }
                }
            }
        }
    }
}

/**
 * Agrupa los roles de color semánticos consumidos por la interfaz Compose.
 * La instancia se construye según tema del sistema y evita que cada pantalla
 * resuelva individualmente la paleta.
 */
private data class Colors(val primary: Color, val onPrimary: Color, val surface: Color, val onSurface: Color, val variant: Color, val error: Color, val card: Color, val outline: Color, val secondary: Color, val success: Color) {
    val tertiary: Color get() = success
}

/**
 * Contenido estructurado de la constancia que la pantalla presenta antes de habilitar
 * el uso de la aplicación. Los encabezados y párrafos son textos visibles literales;
 * la versión que se persiste al aceptar se mantiene por separado en CONSENT_VERSION.
 */
private val consent = listOf(
    "CONSTANCIA DE AUTORIZACIÓN PARA EL USO DE LA APLICACIÓN DE APOYO AL TAMIZAJE DE CARCINOMA BASOCELULAR" to listOf("Por medio de la presente, la persona usuaria declara que ha leído íntegramente esta constancia, que comprende su contenido y que acepta sus términos en los siguientes alcances. Si no está de acuerdo con alguno de ellos, deberá seleccionar la opción de no aceptación y no podrá utilizar la aplicación."),
    "I. Objeto y naturaleza de la aplicación" to listOf("La aplicación es una herramienta tecnológica de apoyo al tamizaje de imágenes dermatoscópicas, orientada a la detección sugestiva de carcinoma basocelular (BCC). Su finalidad es apoyar el trabajo del personal de salud y la investigación sobre usabilidad de sistemas de apoyo diagnóstico. La aplicación no emite diagnósticos, no sustituye la valoración de un profesional de la salud y no constituye, por sí misma, una indicación terapéutica."),
    "II. Uso exclusivamente médico y responsabilidad profesional" to listOf("Los resultados mostrados por la aplicación tienen carácter orientativo y deben ser interpretados por personal sanitario capacitado, en conjunto con la historia clínica, la exploración física y los estudios complementarios que correspondan. Ninguna conducta clínica deberá adoptarse únicamente con fundamento en la salida de esta herramienta. Ante cualquier hallazgo dudoso o preocupante, la persona usuaria deberá acudir a un especialista.", "Como todo sistema de apoyo, la aplicación puede producir resultados incorrectos, tanto falsos positivos como falsos negativos. Su uso no reemplaza el juicio clínico profesional ni los métodos diagnósticos establecidos."),
    "III. Tratamiento de las imágenes: procesamiento local" to listOf("Las imágenes individuales seleccionadas por la persona usuaria se procesan en el dispositivo y no se cargan al servidor por el flujo de inferencia.", "Cuando se participa en una validación de subconjuntos, la aplicación descarga las imágenes del repositorio de estudio y las conserva temporalmente en la caché local. La aplicación no vuelve a enviar esos archivos de imagen, pero sí transmite al servidor el identificador del subconjunto, los nombres de archivo y las etiquetas BCC/No-BCC seleccionadas por el profesional para calcular las métricas."),
    "IV. Encuesta de usabilidad y datos personales" to listOf("Después de la primera evaluación realizada con la aplicación, se solicita responder un cuestionario de usabilidad de diez preguntas, con escala de 1 a 5. La persona participante podrá registrar su nombre o participar de forma anónima. En caso de anonimato, sus respuestas no podrán asociarse a su identidad.", "La encuesta transmite el nombre solo si la persona decide proporcionarlo, la condición de anonimato, las diez respuestas, fecha y hora, tipo de evaluación, y versiones de aplicación y consentimiento. La validación remota transmite, además, el identificador del subconjunto, nombres de archivo y selecciones profesionales; el Worker los compara con las etiquetas oficiales privadas y conserva las métricas agregadas y versiones de aplicación/consentimiento. Estos datos se almacenan en servicios en la nube para el análisis del estudio.", "Los datos recopilados no serán vendidos ni cedidos a terceros con fines comerciales. Los resultados del estudio se presentarán de forma agregada y sin datos que permitan la identificación directa de las personas participantes, salvo autorización expresa en contrario."),
    "V. Voluntariedad, derechos y conservación de los datos" to listOf("La participación en la encuesta es voluntaria. Quien decide no completarla puede cerrar la aplicación en cualquier momento, en cuyo caso no se enviará ninguna respuesta y los datos ingresados en el formulario local serán descartados.", "Quien haya enviado el cuestionario con su nombre podrá ejercer sus derechos de acceso, rectificación, cancelación y oposición escribiendo a los autores de la aplicación por los canales previstos. Si la participación fue anónima, al no existir vínculo con la identidad, no será posible localizar ni eliminar registros individuales.", "Los datos se conservarán durante el plazo necesario para cumplir la finalidad del estudio desde la finalización del estudio y, vencido ese plazo, serán eliminados de forma segura."),
    "VI. Limitaciones de la herramienta" to listOf("La aplicación constituye un prototipo de investigación y no es un dispositivo médico certificado. No ha sido validada para reemplazar métodos diagnósticos establecidos, como la dermatoscopia especializada o el estudio histopatológico, ni para su uso autónomo sin supervisión profesional. La IA de apoyo fue desarrollada con conjuntos de imágenes de referencia, por lo que su desempeño puede variar en poblaciones, equipos de captura o condiciones distintas de las evaluadas en el estudio."),
    "VII. Declaración de aceptación" to listOf("Al marcar la casilla de lectura y pulsar «Acepto», la persona usuaria declara que ha leído y comprendido la totalidad de esta constancia; que entiende que la aplicación es exclusivamente de apoyo al tamizaje y no un diagnóstico; que las imágenes individuales se procesan localmente, mientras que las imágenes de subconjuntos se descargan desde el repositorio del estudio y sus nombres y selecciones profesionales se envían al Worker para calcular métricas; y que autoriza el envío y almacenamiento de las respuestas del cuestionario de usabilidad en los términos descritos, cuando decida completarlo."),
    "Autores de la aplicación" to listOf("MEZA CORDOVA ARYEL ORLANDO", "MUGA PONCE FRANCO NICOLAS")
)

/**
 * Presenta la constancia, registra lectura y permite aceptar o salir sin aceptar.
 * La acción afirmativa solo se ejecuta tras marcar la casilla; el rechazo termina
 * la actividad y no escribe la versión de consentimiento.
 */
@Composable private fun ConsentPage(c: Colors, activity: MainActivity, onAccept: () -> Unit) {
    var checked by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().background(c.surface).windowInsetsPadding(WindowInsets.safeDrawing).imePadding().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f).fillMaxWidth().border(1.dp, c.outline, RoundedCornerShape(12.dp)).padding(12.dp).verticalScroll(rememberScrollState())) {
            consent.forEach { (heading, paragraphs) ->
                Column(Modifier.padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(heading, color = c.primary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    paragraphs.forEach { Text(it, color = c.onSurface, fontSize = 14.sp, lineHeight = 21.sp) }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { checked = !checked }) {
            Box(Modifier.size(22.dp).border(2.dp, c.primary, RoundedCornerShape(4.dp)).background(if (checked) c.primary else Color.Transparent), contentAlignment = Alignment.Center) {
                if (checked) Text("✓", color = c.onPrimary, fontSize = 14.sp)
            }
            Spacer(Modifier.width(12.dp))
            Body(c, "He leído la constancia de autorización")
        }
        if (error.isNotEmpty()) Text(error, color = c.error)
        ActionButton(c, "Acepto", onClick = { if (checked) onAccept() else error = "Debes leer y aceptar la constancia para continuar." }, disabled = !checked)
        ActionButton(c, "No acepto", outline = true, danger = true, onClick = { activity.finish() })
    }
}

/**
 * Renderiza un encabezado con escala compacta opcional y color primario.
 * El indicador small reduce tamaño/peso y mantiene el mismo rol visual de marca.
 */
@Composable private fun Heading(c: Colors, text: String, small: Boolean = false) { Text(text, color = c.primary, fontSize = if (small) 18.sp else 28.sp, fontWeight = if (small) FontWeight.Medium else FontWeight.Normal, lineHeight = if (small) 24.sp else 34.sp) }
/**
 * Presenta texto de cuerpo con color y tamaño configurables.
 * El tamaño determina también el interlineado; color y texto se reciben del
 * llamador para conservar consistencia de estilo por pantalla.
 */
@Composable private fun Body(c: Colors, text: String, color: Color = c.onSurface, size: Int = 14) { Text(text, color = color, fontSize = size.sp, lineHeight = if (size == 14) 20.sp else 24.sp) }

/**
 * Agrupa contenido en superficie o contenedor transparente.
 * La variante decorada añade borde, radio, fondo y elevación; ambas variantes
 * conservan espaciado vertical y exponen ColumnScope al contenido.
 */
@Composable private fun CardBox(c: Colors, decorated: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        Modifier.fillMaxWidth(),
        shape = if (decorated) RoundedCornerShape(12.dp) else RoundedCornerShape(0.dp),
        color = if (decorated) c.card else Color.Transparent,
        border = if (decorated) BorderStroke(0.5.dp, c.outline) else null,
        shadowElevation = if (decorated) 2.dp else 0.dp
    ) {
        Column(Modifier.padding(if (decorated) 16.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

/**
 * Construye botón de ancho completo con color semántico y activación opcional.
 * El estado disabled reduce opacidad y evita clics; icono y contorno son
 * opcionales y la acción se delega al llamador.
 */
@Composable private fun ActionButton(c: Colors, label: String, icon: String? = null, outline: Boolean = false, danger: Boolean = false, disabled: Boolean = false, onClick: () -> Unit) {
    val color = if (danger) c.error else c.primary
    val shape = RoundedCornerShape(24.dp)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 40.dp).alpha(if (disabled) .45f else 1f).clip(shape)
            .border(1.dp, color, shape)
            .background(if (outline) Color.Transparent else color)
            .clickable(enabled = !disabled, onClick = onClick)
            .padding(horizontal = 24.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (icon != null) {
            DermicaIcon(icon, if (outline) color else c.onPrimary, 20.dp)
            Spacer(Modifier.width(8.dp))
        }
        Text(label, color = if (outline) color else c.onPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

/**
 * Muestra la advertencia constante de apoyo a decisión sin sustituir diagnóstico profesional.
 * No recibe estado ni eventos; su contenido se mantiene estable en todas las pantallas.
 */
@Composable private fun Disclaimer(c: Colors) { CardBox(c) { Text("Esta aplicación apoya la decisión médica; no sustituye el diagnóstico profesional.", color = c.onSurface, fontSize = 12.sp, lineHeight = 18.sp) } }

/**
 * Presenta navegación inferior accesible y marca la ruta activa.
 * Solo ofrece Inicio, Historial y Configuración y propaga la ruta escogida al
 * callback, sin conservar estado de navegación propio.
 */
@Composable private fun RootBar(c: Colors, active: String, navigate: (String) -> Unit) {
        Row(Modifier.fillMaxWidth().background(c.card).navigationBarsPadding().height(80.dp).border(BorderStroke(.5.dp, c.outline)), horizontalArrangement = Arrangement.SpaceAround, verticalAlignment = Alignment.CenterVertically) {
        listOf(Triple("Home", "home", "Inicio"), Triple("History", "history", "Historial"), Triple("Settings", "settings", "Configuración")).forEach { (route, icon, label) ->
            Column(Modifier.weight(1f).height(56.dp).clickable { navigate(route) }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                DermicaIcon(icon, if (route == active) c.primary else c.variant, 24.dp)
                Text(label, color = if (route == active) c.primary else c.variant, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}

/**
 * Resuelve un nombre lógico a icono Material y aplica tamaño/color indicados.
 * Los nombres desconocidos caen al icono de expansión hacia abajo para conservar
 * un elemento visible en vez de fallar durante composición.
 */
@Composable private fun DermicaIcon(name: String, color: Color, size: androidx.compose.ui.unit.Dp = 20.dp) {
    val image = when (name) {
        "home" -> Icons.Filled.Home
        "history" -> Icons.Filled.History
        "settings" -> Icons.Filled.Settings
        "image" -> Icons.Filled.Image
        "folder" -> Icons.Filled.Folder
        "download" -> Icons.Filled.Download
        "delete" -> Icons.Filled.Delete
        "close" -> Icons.Filled.Close
        "visibility" -> Icons.Filled.Visibility
        "refresh" -> Icons.Filled.Refresh
        "expand-less" -> Icons.Filled.ExpandLess
        else -> Icons.Filled.ExpandMore
    }
    Icon(image, contentDescription = name, modifier = Modifier.size(size), tint = color)
}

/**
 * Proporciona fondo, desplazamiento vertical y márgenes comunes a páginas.
 * Recibe contenido de columna y mantiene un ancho legible centrado por los
 * modificadores de layout.
 */
@Composable private fun Page(c: Colors, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(c.surface).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
}

/**
 * Renderiza inicio con estado de IA y accesos a imagen individual o validación.
 * Deshabilita inferencia si el modelo no está listo, presenta el aviso de uso y
 * delega navegación/selección a callbacks superiores.
 */
@Composable private fun HomePage(c: Colors, modelStatus: String, installedModel: InstalledModel?, navigate: (String) -> Unit) {
    Page(c) {
        Heading(c, "APP_DERMICA")
        Body(c, "Apoyo al tamizaje de carcinoma basocelular", c.variant)
        Disclaimer(c)
        CardBox(c) {
            Body(c, when (modelStatus) { "READY" -> "IA lista"; "CHECKING" -> "Comprobando IA…"; else -> "IA no disponible" }, when (modelStatus) { "READY" -> c.success; "CHECKING" -> c.secondary; else -> c.error })
        }
        CardBox(c) {
            Body(c, "Imagen única", c.onSurface, 18)
            Body(c, "Elige una imagen dermatoscópica y obtén el resultado del tamizaje.", c.variant)
            if (modelStatus != "READY") Body(c, if (modelStatus == "CHECKING") "Preparando la IA, un momento…" else "IA no disponible. Revisa Configuración.", c.error)
            ActionButton(c, "Subir imagen", "image", disabled = modelStatus != "READY") { navigate("PickImage") }
        }
        CardBox(c) {
            Body(c, "Participar en validación", c.onSurface, 18)
            Body(c, "Valida subconjuntos con la IA como apoyo para medir su utilidad.", c.variant)
            ActionButton(c, "Participar en validación", "folder", outline = true) { navigate("Subset") }
        }
    }
}

/**
 * Muestra historial local de imágenes/subconjuntos, detalles, selección profesional y métricas.
 * Recibe callbacks para reanudar, modificar diagnósticos, validar y borrar; el
 * título diferencia vista histórica de flujo activo, cambiando expansión y
 * reglas de elegibilidad. Los diálogos locales confirman eliminaciones.
 */
@Composable private fun HistoryPage(
    c: Colors, history: org.json.JSONArray,
    onResume: (Long) -> Unit,
    onDoctor: (Long, String, String?) -> Unit,
    onValidate: (Long) -> Unit,
    title: String = "Historial",
    validationMessage: String = "",
    onDeleteEntry: (Long) -> Unit = {},
    onDeleteAll: () -> Unit = {}
) {
    var inspectionUri by remember { mutableStateOf<String?>(null) }
    var deleteEntryId by remember { mutableStateOf<Long?>(null) }
    var confirmDeleteAll by remember { mutableStateOf(false) }
    val expanded = remember(title) {
        mutableStateMapOf<String, Boolean>().apply {
            if (title != "Historial") for (i in 0 until history.length()) put(history.getJSONObject(i).optString("id"), true)
        }
    }
    Page(c) {
        Heading(c, title, small = title != "Historial")
        if (title == "Historial" && history.length() > 0) ActionButton(c, "Borrar todo", "delete", outline = true, danger = true) { confirmDeleteAll = true }
        if (validationMessage.isNotEmpty()) Body(c, validationMessage, c.error)
        if (history.length() == 0) CardBox(c) { Body(c, "Todavía no hay predicciones") }
        else (0 until history.length()).forEach { index ->
            val item = history.getJSONObject(index)
            val key = item.optString("id")
            val open = title != "Historial" || expanded[key] == true
            CardBox(c, decorated = title == "Historial" || item.optString("kind") == "image") {
                if (title == "Historial") Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    IconButton(onClick = { deleteEntryId = item.optLong("id") }) { DermicaIcon("delete", c.error, 22.dp) }
                }
                if (item.optString("kind") == "image") {
                    val historyPrediction = SubsetLogic.historyPrediction(
                        item.optString("verdict").takeUnless { it.isBlank() || it == "null" },
                        (item.opt("rawProbability") as? Number)?.toDouble(),
                        (item.opt("noBccProbability") as? Number)?.toDouble(),
                        (item.opt("confidence") as? Number)?.toDouble(),
                    )
                    val verdict = historyPrediction.label ?: "UNKNOWN"
                    Row(Modifier.fillMaxWidth().clickable { expanded[key] = !open }, verticalAlignment = Alignment.CenterVertically) {
                        val uri = item.optString("imageUri").takeIf { it.isNotBlank() && it != "null" }
                        if (uri != null) UriPreview(Uri.parse(uri), Modifier.size(56.dp), true)
                        Column(Modifier.weight(1f).padding(start = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Body(c, item.optString("imageName", "Imagen"), size = 18)
                            val verdictText = when (verdict) {
                                "BCC" -> if (historyPrediction.hasProbabilities) "BCC" else "BCC (sin probabilidad guardada)"
                                "NO_BCC" -> if (historyPrediction.hasProbabilities) "No-BCC" else "No-BCC (sin probabilidad guardada)"
                                else -> "Sin salida"
                            }
                            Body(c, verdictText,
                                when (verdict) { "BCC" -> c.error; "NO_BCC" -> c.success; else -> c.variant })
                            Body(c, java.text.DateFormat.getDateTimeInstance().format(java.util.Date(item.optLong("createdAt"))), c.variant, 12)
                        }
                        DermicaIcon(if (open) "expand-less" else "expand-more", c.primary, 24.dp)
                    }
                    if (open) {
                        val uri = item.optString("imageUri").takeIf { it.isNotBlank() && it != "null" }
                        if (uri != null) {
                            UriPreview(Uri.parse(uri), Modifier.fillMaxWidth().height(240.dp), false)
                            IconButton(onClick = { inspectionUri = uri }) { DermicaIcon("visibility", c.primary, 24.dp) }
                        }
                        if (historyPrediction.invalid) {
                            Body(c, "Imagen no válida: la IA no pudo procesarla como dermoscópica.")
                            Body(c, item.optString("error"), c.variant)
                        } else if (!historyPrediction.hasProbabilities && historyPrediction.label != null) {
                            Body(c, "Etiqueta guardada; no se almacenaron probabilidades para esta evaluación.", c.variant)
                        } else if (!historyPrediction.hasProbabilities) {
                            Body(c, "No hay etiqueta ni probabilidades guardadas para esta evaluación.", c.variant)
                        } else {
                            val bcc = historyPrediction.bccProbability!!
                            val noBcc = historyPrediction.noBccProbability!!
                            val confidence = historyPrediction.confidence!!
                            Body(c, "Confianza: ${"%.1f".format(confidence*100)} %")
                            Body(c, "Probabilidad BCC: ${"%.1f".format(bcc*100)} %")
                            Body(c, "Probabilidad No-BCC: ${"%.1f".format(noBcc*100)} %")
                        }
                    }
                } else {
                    Row(Modifier.fillMaxWidth().then(if (title == "Historial") Modifier.clickable { expanded[key] = !open } else Modifier), verticalAlignment = Alignment.CenterVertically) {
                        if (title == "Historial") DermicaIcon("folder", c.primary, 36.dp)
                        Column(Modifier.weight(1f).padding(start = if (title == "Historial") 12.dp else 0.dp)) {
                            if (title == "Historial") {
                                Body(c, SubsetLogic.displayName(item.optString("folderLabel")), size = 18)
                                item.optString("group").takeIf { it.isNotBlank() }?.let { Body(c, "Grupo $it", c.variant) }
                                Box(Modifier.align(Alignment.Start).background(if (item.optString("status") == "PENDING") c.error else c.success, RoundedCornerShape(16.dp)).padding(horizontal = 12.dp, vertical = 5.dp)) {
                                    Text(if (item.optString("status") == "PENDING") "Pendiente de validación" else "Validado", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                }
                                Body(c, java.text.DateFormat.getDateTimeInstance().format(java.util.Date(item.optLong("createdAt"))), c.variant)
                            } else Heading(c, SubsetLogic.displayName(item.optString("folderLabel")), small = true)
                        }
                        if (title == "Historial") DermicaIcon(if (open) "expand-less" else "expand-more", c.primary, 24.dp)
                    }
                    if (open) {
                        val images = item.optJSONArray("images") ?: org.json.JSONArray()
                        for (i in 0 until images.length()) {
                            val image = images.getJSONObject(i)
                            val imageId = image.optString("id")
                            val imageOpen = expanded["$key:$imageId"] == true
                            CardBox(c, decorated = !(title == "Historial" && item.optString("kind") == "subset")) {
                                Row(Modifier.fillMaxWidth().clickable { expanded["$key:$imageId"] = !imageOpen }, verticalAlignment = Alignment.CenterVertically) {
                                    UriPreview(Uri.parse(image.optString("uri")), Modifier.size(56.dp), true)
                                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                        Body(c, image.optString("name"), size = 18)
                                        val modelDiagnosis = image.optString("modelDiagnosis").takeUnless { it == "null" }
                                         if (!imageOpen && modelDiagnosis == null && item.optString("subsetId").isBlank()) Body(c, "La IA no produjo un diagnóstico sugerido", c.error)
                                         else if (image.isNull("officialDiagnosis") && (title == "Historial" && item.optString("subsetId").isBlank())) Body(c, "Excluida: sin metadata oficial", c.variant)
                                    }
                                    DermicaIcon(if (imageOpen) "expand-less" else "expand-more", c.primary, 24.dp)
                                }
                                if (imageOpen) {
                                    UriPreview(Uri.parse(image.optString("uri")), Modifier.fillMaxWidth().height(240.dp), false)
                                    val diagnosis = image.optString("modelDiagnosis").takeUnless { it == "null" }
                                    val rawProbability = (image.opt("rawProbability") as? Number)?.toDouble()
                                    if (item.optString("group") != "CONTROL") Body(c, SubsetLogic.probableDiagnosisText(diagnosis, rawProbability))
                                    if (diagnosis == null && item.optString("subsetId").isBlank()) Body(c, "La IA no produjo un diagnóstico sugerido", c.error)
                                        if (image.isNull("officialDiagnosis") && (title == "Historial" && item.optString("subsetId").isBlank())) {
                                            Body(c, "Excluida: sin metadata oficial", c.variant)
                                            Body(c, "Sin entrada en la metadata oficial; imagen excluida de métricas.", c.variant)
                                        }
                                    if (item.optString("status") == "PENDING" && (!image.isNull("officialDiagnosis") || title != "Historial" || item.optString("subsetId").isNotBlank())) {
                                        val doctor = image.optString("doctorDiagnosis").takeUnless { it == "null" }
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            listOf("BCC" to "BCC", "NO_BCC" to "No-BCC").forEach { (value, label) ->
                                                OutlinedButton(
                                                    onClick = { onDoctor(item.optLong("id"), imageId, value) },
                                                    modifier = Modifier.weight(1f),
                                                    shape = RoundedCornerShape(18.dp),
                                                    border = BorderStroke(1.dp, c.primary),
                                                    colors = ButtonDefaults.outlinedButtonColors(
                                                        containerColor = if (doctor == value) c.primary else Color.Transparent,
                                                        contentColor = if (doctor == value) c.onPrimary else c.primary
                                                    ),
                                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                                                ) { Text(label) }
                                            }
                                            IconButton(onClick = { inspectionUri = image.optString("uri") }) { DermicaIcon("visibility", c.primary, 24.dp) }
                                        }
                                        Body(c, "Diagnóstico del médico: ${doctor?.let { if (it == "BCC") "BCC" else "No-BCC" } ?: "Sin seleccionar"}", size = 12)
                                    }
                                    if (item.optString("status") == "VALIDATED" && !image.isNull("doctorDiagnosis")) Body(c, "Diagnóstico del médico: ${if (image.optString("doctorDiagnosis") == "BCC") "BCC" else "No-BCC"}")
                                }
                            }
                        }
                        val canValidate = images.length() > 0 && (0 until images.length()).all { i ->
                            val image = images.getJSONObject(i)
                            if (title != "Historial") !image.isNull("doctorDiagnosis")
                            else if (item.optString("subsetId").isNotBlank()) !image.isNull("doctorDiagnosis")
                            else image.isNull("officialDiagnosis") || !image.isNull("doctorDiagnosis")
                        }
                        if (title != "Historial" && item.optString("subsetId").isNotBlank() && item.optString("status") == "PENDING") {
                            Body(c, "Revisa cada imagen y elige el diagnóstico del médico. Tus selecciones se envían al servidor para calcular las métricas.")
                        }
                        if (item.optString("status") == "PENDING") ActionButton(c, "Validar subconjunto", disabled = !canValidate) { onValidate(item.optLong("id")) }
                        if (item.has("tp")) MetricCards(c, item)
                    }
                    if (item.optString("status") == "PENDING" && !open) ActionButton(c, "Continuar validación") { onResume(item.optLong("id")) }
                }
            }
        }
    }
    inspectionUri?.let { uri ->
        var inspectionScale by remember(uri) { mutableFloatStateOf(1f) }
        var inspectionX by remember(uri) { mutableFloatStateOf(0f) }
        var inspectionY by remember(uri) { mutableFloatStateOf(0f) }
        Dialog(onDismissRequest = { inspectionUri = null }) {
            Surface(Modifier.windowInsetsPadding(WindowInsets.safeDrawing), shape = RoundedCornerShape(12.dp), color = c.card) {
                Box(Modifier.fillMaxWidth().padding(16.dp)) {
                    BoxWithConstraints(Modifier.fillMaxWidth().height(420.dp).clipToBounds()) {
                        val density = androidx.compose.ui.platform.LocalDensity.current
                        val w = with(density) { maxWidth.toPx() }; val h = with(density) { maxHeight.toPx() }
                        UriPreview(Uri.parse(uri), Modifier.fillMaxSize().pointerInput(uri) {
                            detectTransformGestures { centroid, pan, zoom, _ ->
                                val old = inspectionScale
                                val next = (old * zoom).coerceIn(1f, 4f)
                                val cx = centroid.x - w / 2; val cy = centroid.y - h / 2
                                if (next == 1f) { inspectionX = 0f; inspectionY = 0f }
                                else {
                                    val ratio = next / old
                                    inspectionX = cx + (inspectionX - cx) * ratio + pan.x
                                    inspectionY = cy + (inspectionY - cy) * ratio + pan.y
                                }
                                inspectionScale = next
                            }
                        }.graphicsLayer(scaleX = inspectionScale, scaleY = inspectionScale, translationX = inspectionX, translationY = inspectionY), false)
                    }
                    IconButton(onClick = { inspectionScale = 1f; inspectionX = 0f; inspectionY = 0f; inspectionUri = null }, modifier = Modifier.align(Alignment.TopEnd).background(c.card, RoundedCornerShape(50))) {
                        DermicaIcon("close", c.onSurface, 24.dp)
                    }
                }
            }
        }
    }
    deleteEntryId?.let { id ->
        AlertDialog(
            onDismissRequest = { deleteEntryId = null },
            title = { Text("Borrar del historial") },
            text = { Text("Esta entrada se eliminará solo de este dispositivo.") },
            confirmButton = { TextButton(onClick = { deleteEntryId = null; onDeleteEntry(id) }) { Text("Borrar") } },
            dismissButton = { TextButton(onClick = { deleteEntryId = null }) { Text("Cancelar") } }
        )
    }
    if (confirmDeleteAll) AlertDialog(
        onDismissRequest = { confirmDeleteAll = false },
        title = { Text("Borrar todo") },
        text = { Text("Se eliminarán todas las entradas locales del historial.") },
        confirmButton = { TextButton(onClick = { confirmDeleteAll = false; onDeleteAll() }) { Text("Borrar todo") } },
        dismissButton = { TextButton(onClick = { confirmDeleteAll = false }) { Text("Cancelar") } }
    )
}

/**
 * Presenta estado, versión, progreso, descarga y eliminación de IA, junto con leyenda métrica.
 * La interacción de descarga/borrado se delega a la actividad; el diálogo solo
 * confirma antes de invocar el callback destructivo.
 */
@Composable private fun SettingsPage(
    c: Colors, activity: MainActivity, status: String, model: InstalledModel?,
    progress: Pair<Long, Long?>?, releaseMessage: String,
    onDownload: () -> Unit, onDelete: () -> Unit, onHome: () -> Unit
) {
    var dialog by remember { mutableStateOf(false) }
    Page(c) {
        Heading(c, "Configuración")
        Body(c, "IA", size = 18)
        CardBox(c) {
            Body(c, when (status) { "READY" -> "IA lista"; "DOWNLOADING" -> "Descargando IA…"; "CHECKING" -> "Comprobando IA…"; "FAILED" -> "Error de integridad de la IA"; else -> "IA no disponible" }, if (status == "READY") c.success else c.error)
        }
        if (model != null) CardBox(c) {
            Body(c, "Versión instalada: ${model.version}")
            Body(c, "SHA-256: ${model.sha256.take(8)}…")
            ActionButton(c, "Eliminar IA", "delete", outline = true, danger = true) { dialog = true }
        }
        Body(c, "Actualización", size = 18)
        ActionButton(c, if (model == null) "Descargar IA" else "Buscar actualización", "download", disabled = status == "DOWNLOADING" || status == "CHECKING") { onDownload() }
        if (progress != null) CardBox(c) { Body(c, "Descargando… ${(progress.first / 1048576.0).format1()}${progress.second?.let { " de ${(it / 1048576.0).format1()} MB (${(progress.first * 100 / it.coerceAtLeast(1))}%)" } ?: " MB leídos"}") }
        if (releaseMessage.isNotEmpty()) Body(c, releaseMessage, c.primary)
        if (dialog) AlertDialog(modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing), onDismissRequest = { dialog = false }, title = { Text("Eliminar IA") }, text = { Text("Se eliminará la IA de este dispositivo. La aplicación quedará sin IA hasta que la descargues de nuevo desde el servidor.") }, confirmButton = { TextButton(onClick = { dialog = false; onDelete() }) { Text("Eliminar") } }, dismissButton = { TextButton(onClick = { dialog = false }) { Text("Cancelar") } })
        CardBox(c) {
            Body(c, "Leyenda de siglas", size = 18)
            Body(c, "TA — Tasa de aciertos: proporción de imágenes clasificadas correctamente.")
            Body(c, "NFS — Falsas sospechas: imágenes sin carcinoma reportadas con carcinoma.")
            Body(c, "PEO — Errores de omisión: casos con carcinoma no detectados.")
            Body(c, "TP — Verdaderos positivos · TN — Verdaderos negativos.")
            Body(c, "FP — Falsos positivos · FN — Falsos negativos.")
        }
        ActionButton(c, "Volver a inicio", outline = true, onClick = onHome)
    }
}

/**
 * Formatea un número con una cifra decimal usando punto independiente de la configuración regional.
 * Se usa en métricas visibles para mantener formato estable; valores no finitos
 * conservan la representación textual propia de String.format.
 */
private fun Double.format1(): String = String.format(java.util.Locale.ROOT, "%.1f", this)

/**
 * Muestra resultado individual, confianza, probabilidades y rutas de retorno.
 * Si falta predicción usa valores neutros y una clase no-BCC por la expresión
 * visible; el llamador normalmente navega aquí solo tras inferencia válida.
 */
@Composable private fun ResultPage(c: Colors, name: String, uri: Uri?, prediction: Prediction?, navigate: (String) -> Unit) {
    Page(c) {
        Body(c, name.ifBlank { "Imagen seleccionada" }, c.variant)
        if (uri != null) UriPreview(uri, Modifier.size(240.dp).align(Alignment.CenterHorizontally), false)
        Text(if (prediction?.verdict == "BCC") "Carcinoma basocelular" else "No carcinoma basocelular", Modifier.fillMaxWidth(), color = if (prediction?.verdict == "BCC") c.error else c.primary, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Body(c, "Confianza: ${"%.1f".format((prediction?.confidence ?: 0.0)*100)} %")
        CardBox(c) { Body(c, "Probabilidad BCC: ${"%.1f".format((prediction?.bcc ?: 0.0)*100)} %"); Body(c, "Probabilidad No-BCC: ${"%.1f".format((prediction?.noBcc ?: 0.0)*100)} %") }
        Disclaimer(c)
        ActionButton(c, "Otra imagen") { navigate("Home") }
        ActionButton(c, "Ver historial", outline = true) { navigate("History") }
    }
}

/**
 * Decodifica URI de imagen con submuestreo y dibuja vista o placeholder.
 * Captura errores de lectura/decodificación con runCatching, limita memoria
 * para imágenes grandes y permite seleccionar ajuste Crop o Fit.
 */
@Composable private fun UriPreview(uri: Uri, modifier: Modifier, crop: Boolean) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val image = remember(uri) {
        runCatching {
            val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.contentResolver.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it, null, bounds) }
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= 512 && bounds.outHeight / (sample * 2) >= 512) sample *= 2
            context.contentResolver.openInputStream(uri)?.use {
                android.graphics.BitmapFactory.decodeStream(it, null, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
            }
        }.getOrNull()
    }
    if (image != null) Image(image, contentDescription = "Imagen evaluada", modifier = modifier, contentScale = if (crop) ContentScale.Crop else ContentScale.Fit)
    else Box(modifier.background(Color(0xFFCBD5E1), RoundedCornerShape(if (crop) 8.dp else 12.dp)), contentAlignment = Alignment.Center) { DermicaIcon("image", Color(0xFF475569), 32.dp) }
}

/**
 * Presenta catálogo remoto, disponibilidad de IA, errores y acciones de participación.
 * Prioriza etiquetas de validación/historial y bloquea aperturas simultáneas
 * mediante el identificador opening; las llamadas se delegan a la pantalla raíz.
 */
@Composable private fun SubsetPage(c: Colors, modelStatus: String,
    experimentalCatalog: List<RemoteSubset>, controlCatalog: List<RemoteSubset>,
    loading: Boolean, error: String, opening: String?, history: org.json.JSONArray,
    onRefresh: () -> Unit, onDownload: () -> Unit,
    onOpen: (RemoteSubset) -> Unit, onBack: () -> Unit) {
    var experimentalExpanded by remember { mutableStateOf(false) }
    var controlExpanded by remember { mutableStateOf(false) }
    Page(c) {
        Heading(c, "Participar en validación", true)
        Body(c, "Un profesional de la salud valida subconjuntos con la IA como apoyo para medir su utilidad.")
        Body(c, "Elige que modalidad de validación quieres realizar")
        listOf(
            Triple("EXPERIMENTAL", experimentalExpanded, experimentalCatalog),
            Triple("CONTROL", controlExpanded, controlCatalog)
        ).forEach { (group, expanded, catalog) ->
            val legend = if (group == "CONTROL")
                "GRUPO CONTROL: La validación es con la finalidad de ver como un medico detecta el carcinoma basocelular en imagenes dermoscopicas sin el uso de nuestra aplicacion movil con IA."
            else
                "GRUPO EXPERIMENTAL: La validacion es con la finalidad de ver como un medico detecta el carcinoma basocelular en imagenes dermoscopicas usando nuestra aplicacion movil con IA."
            CardBox(c) {
                Column {
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            if (group == "CONTROL") controlExpanded = !controlExpanded
                            else experimentalExpanded = !experimentalExpanded
                        },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("GRUPO $group", Modifier.weight(1f), color = c.onSurface, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                        DermicaIcon(if (expanded) "expand-less" else "expand-more", c.primary, 24.dp)
                    }
                    if (expanded) {
                        Body(c, legend, c.variant)
                        if (group == "EXPERIMENTAL" && modelStatus != "READY") {
                            Body(c, "No tiene IA instalada", c.error)
                            ActionButton(c, "Descargar IA", "download", onClick = onDownload)
                        }
                        if (loading) Body(c, "Cargando…", c.variant)
                        if (error.isNotEmpty()) Body(c, error, c.error)
                        if (!loading && error.isEmpty() && catalog.isEmpty()) Body(c, "No hay subconjuntos disponibles.")
                        catalog.forEach { subset ->
                            val inHistory = (0 until history.length()).any {
                                val item = history.getJSONObject(it)
                                item.optString("kind") == "subset" &&
                                    item.optString("group") == group && item.optString("subsetId") == subset.id
                            }
                            val label = SubsetLogic.catalogLabel(subset.status, inHistory)
                            CardBox(c) {
                                Column {
                                    Body(c, SubsetLogic.displayName(subset.id), size = 18)
                                    Body(c, "${subset.imageCount} imágenes · $label")
                                    if (label == "Disponible") OutlinedButton(
                                        onClick = { onOpen(subset) },
                                        enabled = opening == null,
                                        shape = RoundedCornerShape(18.dp),
                                        border = BorderStroke(1.dp, c.primary),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                    ) {
                                        Text(if (opening == subset.id) "Cargando…" else "Participar", color = c.primary)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        ActionButton(c, "Refrescar catálogo", "refresh", outline = true, disabled = loading, onClick = onRefresh)
        ActionButton(c, "Volver", outline = true, onClick = onBack)
    }
}

/**
 * Renderiza una pantalla simplificada de selección diagnóstica y navegación.
 * Mantiene una selección local para habilitar validación; la vista no recibe
 * imágenes ni persiste el juicio, por lo que el flujo operativo usa HistoryPage.
 */
@Composable private fun ValidationPage(c: Colors, navigate: (String) -> Unit) {
    var diagnosis by remember { mutableStateOf("") }
    Page(c) {
        Heading(c, "Validación del diagnóstico")
        CardBox(c) {
            Body(c, "Diagnóstico sugerido por la IA: Sin salida de la IA", c.variant)
            Body(c, "Diagnóstico seleccionado", c.variant)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { diagnosis = "BCC" }) { Text("BCC") }
                Button(onClick = { diagnosis = "No-BCC" }) { Text("No-BCC") }
            }
            ActionButton(c, "Inspeccionar", "visibility", outline = true) {}
        }
        ActionButton(c, "Validar subconjunto", disabled = diagnosis.isEmpty()) { navigate("SubsetResult") }
    }
}

/**
 * Muestra las métricas de un subconjunto validado como tarjetas individuales
 * dentro de su tarjeta desplegable: en la primera fila TA, NFS y PEO, y en la
 * segunda TP, TN, FP y FN, cada una con su etiqueta y su valor centrados. El
 * componente solo formatea valores ya calculados —localmente para subconjuntos
 * legados o devueltos por el servidor para los remotos— y no altera el
 * historial; por eso las mismas tarjetas permanecen visibles cada vez que el
 * usuario reabre el subconjunto validado.
 */
@Composable private fun MetricCards(c: Colors, event: org.json.JSONObject) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MetricCard(c, "TA", "${event.optDouble("ta").format1()} %", Modifier.weight(1f))
            MetricCard(c, "NFS", "${event.optInt("nfs")}", Modifier.weight(1f))
            MetricCard(c, "PEO", "${event.optDouble("peo").format1()} %", Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MetricCard(c, "TP", "${event.optInt("tp")}", Modifier.weight(1f))
            MetricCard(c, "TN", "${event.optInt("tn")}", Modifier.weight(1f))
            MetricCard(c, "FP", "${event.optInt("fp")}", Modifier.weight(1f))
            MetricCard(c, "FN", "${event.optInt("fn")}", Modifier.weight(1f))
        }
    }
}

/**
 * Tarjeta individual de una métrica: etiqueta pequeña en tono secundario y
 * valor destacado centrado, con borde y fondo del tema para que el conjunto
 * de tarjetas se lea como una rejilla uniforme dentro de la tarjeta padre.
 */
@Composable private fun MetricCard(c: Colors, label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier
            .border(1.dp, c.outline, RoundedCornerShape(12.dp))
            .background(c.surface, RoundedCornerShape(12.dp))
            .padding(vertical = 10.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(label, color = c.variant, fontSize = 12.sp)
        Text(value, color = c.onSurface, fontSize = 16.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 2.dp))
    }
}

/**
 * Presenta las métricas persistidas del evento o marcadores cuando todavía no
 * están disponibles, y ofrece navegación hacia historial o inicio. Distingue
 * lote y subconjunto solo en el título; no calcula ni muta resultados, y trata
 * un evento nulo o sin la clave de TP como resultado aún no validado.
 */
@Composable private fun SubsetResultPage(c: Colors, batch: Boolean, event: org.json.JSONObject?, navigate: (String) -> Unit) {
    Page(c) {
        Heading(c, if (batch) "Resultado de lote" else "Resultado de subconjunto")
        CardBox(c) {
            if (event != null && event.has("tp")) {
                MetricCards(c, event)
            } else {
                Body(c, "TA —"); Body(c, "NFS —"); Body(c, "PEO —"); Body(c, "TP — · TN — · FP — · FN —")
            }
        }
        ActionButton(c, "Ver historial", outline = true) { navigate("History") }
        ActionButton(c, "Volver a inicio") { navigate("Home") }
    }
}

private val susQuestions = listOf("Me gustaría usar esta herramienta frecuentemente.", "Considero que esta herramienta es innecesariamente compleja.", "Considero que la herramienta es fácil de usar.", "Considero necesario el apoyo de personal experto para poder utilizar esta herramienta.", "Considero que las funciones de la herramienta están bien integradas.", "Considero que la herramienta presenta muchas contradicciones.", "Imagino que la mayoría de las personas aprenderían a usar esta herramienta rápidamente.", "Considero que el uso de esta herramienta es tedioso.", "Me sentí muy confiado al usar la herramienta.", "Necesité saber bastantes cosas antes de poder empezar a usar esta herramienta.")
/**
 * Presenta diez preguntas SUS con nombre/anonimato y valida respuestas antes de enviar.
 * Mantiene puntuaciones locales, alterna identidad anónima y solo habilita
 * envío cuando las diez respuestas están en [1,5] y la identidad es coherente.
 * La persistencia/envío se delegan al callback; errores se muestran sin borrar
 * respuestas durante la composición.
 */
@Composable private fun SurveyPage(c: Colors, sendError: String, onSend: (String, Boolean, List<Int>) -> Unit) {
    val answers = remember { mutableStateListOf<Int>().apply { repeat(10) { add(0) } } }
    Column(Modifier.fillMaxSize().background(c.surface).verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Heading(c, "Cuestionario de usabilidad (SUS)", true)
        Body(c, "Escala: 1 = Totalmente en desacuerdo · 5 = Totalmente de acuerdo")
        var name by remember { mutableStateOf("") }
        var anonymous by remember { mutableStateOf(false) }
        OutlinedTextField(value = name, onValueChange = { name = it }, enabled = !anonymous, label = { Text("Nombre") }, modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { anonymous = !anonymous; if (anonymous) name = "" }) {
            Box(Modifier.size(22.dp).border(2.dp, c.primary, RoundedCornerShape(4.dp)).background(if (anonymous) c.primary else Color.Transparent), contentAlignment = Alignment.Center) { if (anonymous) Text("✓", color = c.onPrimary) }
            Spacer(Modifier.width(10.dp)); Body(c, "Registrarme como anónimo")
        }
        susQuestions.forEachIndexed { i, question ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Body(c, "${i + 1}. $question")
                Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                    (1..5).forEach { value -> Box(Modifier.size(42.dp).border(1.dp,c.primary,RoundedCornerShape(21.dp)).background(if (answers[i] == value) c.primary else c.card,RoundedCornerShape(21.dp)).clickable { answers[i] = value }, contentAlignment = Alignment.Center) { Text("$value", color = if (answers[i] == value) c.onPrimary else c.onSurface) } }
                }
            }
        }
        if (sendError.isNotEmpty()) Body(c, sendError, c.error)
        val valid = answers.all { it in 1..5 } && if (anonymous) name.isBlank() else name.isNotBlank()
        ActionButton(c, "Enviar", disabled = !valid) { onSend(name, anonymous, answers.toList()) }
    }
}
