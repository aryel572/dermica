import SwiftUI
import PhotosUI

/**
 * Pantalla inicial con selección de imagen y acceso a validación de subconjuntos.
 * La inferencia ocurre en el dispositivo; predicciones válidas se añaden al
 * historial y la encuesta se intercala si todavía no consta como completada.
 */
struct HomeView: View {
    @EnvironmentObject var store: DermicaStore
    @Binding var path: [Route]
    @State private var selection: PhotosPickerItem?
    /**
     * Presenta controles de inicio y reacciona a una imagen seleccionada.
     * La inferencia, persistencia y posible encuesta se coordinan al cambiar selection.
     */
    var body: some View {
        Page {
            Heading(text: "APP_DERMICA")
            Text("Apoyo al tamizaje de carcinoma basocelular").foregroundStyle(Palette.muted).font(.system(size: 14))
            Disclaimer()
            Card { Text(store.modelAvailable ? "IA lista" : "IA no disponible").foregroundStyle(store.modelAvailable ? Palette.teal : Palette.red) }
            Card {
                Text("Imagen única").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.text)
                BodyText(text: "Elige una imagen dermatoscópica y obtén el resultado del tamizaje.").foregroundStyle(Palette.muted)
                PhotosPicker(selection: $selection, matching: .images) { label("Subir imagen", "photo") }.disabled(!store.modelAvailable)
                if !store.error.isEmpty { BodyText(text: store.error).foregroundStyle(Palette.red) }
            }
            Card {
                Text("Participar en validación").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.text)
                BodyText(text: "Ayuda a validar subconjuntos con apoyo de la IA para medir su utilidad.").foregroundStyle(Palette.muted)
                ActionButton(title: "Participar en validación", icon: "folder", outline: true) { path.append(.subset) }
            }
        }
        .onChange(of: selection) { _, item in
            guard let item else { return }
            Task {
                do {
                    guard let data = try await item.loadTransferable(type: Data.self) else { throw APIError.message("No se pudo leer la imagen seleccionada.") }
                    let result = try ModelRunner.shared.predict(data: data)
                    let name = item.itemIdentifier ?? "Imagen seleccionada"
                    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
                    try data.write(to: file)
                    let entry = HistoryEntry(id: Int(Date().timeIntervalSince1970 * 1000), createdAt: Date(), kind: "image", folderLabel: nil, subsetId: nil, imageName: name, verdict: result.verdict, confidence: result.confidence, rawProbability: result.probabilityBCC, imageURI: file.absoluteString, imageCount: 0, excludedCount: 0, ta: 0, nfs: 0, peo: 0, tp: 0, tn: 0, fp: 0, fn: 0, validationStatus: nil, images: nil, modelFailures: 0)
                    store.add(entry)
                    if !UserDefaults.standard.bool(forKey: "surveyCompleted") {
                        path.append(.result(name, result.verdict == "BCC", result.confidence, result.probabilityBCC))
                        path.append(.survey)
                    } else {
                        path.append(.result(name, result.verdict == "BCC", result.confidence, result.probabilityBCC))
                    }
                } catch { store.error = error.localizedDescription }
            }
        }
    }
    /**
     * Construye la etiqueta visual del selector fotográfico con icono y texto.
     * Recibe contenido puramente visual y no modifica la selección del picker.
     */
    private func label(_ title: String, _ icon: String) -> some View {
        HStack { Image(systemName: icon); Text(title) }.font(.system(size: 14, weight: .medium)).foregroundStyle(Color.white).frame(maxWidth: .infinity, minHeight: 40).background(Palette.teal).clipShape(Capsule())
    }
}

/**
 * Presenta clase, confianza y probabilidades de una inferencia individual.
 * Recibe valores ya calculados y no reinterpreta la salida; el aviso clínico
 * mantiene explícita la limitación de uso del resultado.
 */
struct ResultView: View {
    let name: String
    let bcc: Bool
    let confidence: Double
    let probability: Double
    /**
     * Renderiza resumen legible de la predicción junto con el aviso de uso médico.
     * Las probabilidades se reciben ya procesadas y se presentan como porcentajes.
     */
    var body: some View {
        Page {
            BodyText(text: name).foregroundStyle(Palette.muted)
            Text(bcc ? "Carcinoma basocelular" : "No carcinoma basocelular").font(.system(size: 24, weight: .bold)).multilineTextAlignment(.center).frame(maxWidth: .infinity).foregroundStyle(bcc ? Palette.red : Palette.teal)
            BodyText(text: "Confianza: \(pct(confidence))").frame(maxWidth: .infinity, alignment: .center)
            Card { BodyText(text: "Probabilidad BCC: \(pct(probability))"); BodyText(text: "Probabilidad No-BCC: \(pct(1 - probability))") }
            Disclaimer()
        }.navigationTitle("")
    }
}

/**
 * Muestra historial local y permite revisar, borrar o reanudar validaciones.
 * Las selecciones profesionales se guardan mediante el almacén observable y el
 * historial se refresca al aparecer; la vista no sincroniza el historial remoto.
 */
struct HistoryView: View {
    @EnvironmentObject var store: DermicaStore
    @Binding var path: [Route]
    @State private var expanded: Set<Int> = []
    @State private var expandedImage: Set<String> = []
    /**
     * Compone entradas locales con expansión y acciones específicas por variante.
     * El evento imagen muestra probabilidades; el evento subset permite emitir o revisar juicios.
     */
    var body: some View {
        Page {
            Heading(text: "Historial")
            if !store.history.isEmpty {
                ActionButton(title: "Borrar todo", icon: "trash", outline: true, danger: true) { store.clearHistory() }
            }
            if store.history.isEmpty { Card { BodyText(text: "Todavía no hay predicciones") } }
            ForEach(store.history) { entry in
                Card {
                    HStack {
                        Button { withAnimation { if expanded.contains(entry.id) { expanded.remove(entry.id) } else { expanded.insert(entry.id) } } } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(entry.kind == "image" ? (entry.imageName ?? "Imagen") : (entry.folderLabel ?? "")).font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.text)
                                Text(entry.kind == "image" ? (entry.verdict ?? "") : (entry.validationStatus == "PENDING" ? "Pendiente de validación" : "Validado")).foregroundStyle(Palette.teal)
                                Text(entry.createdAt.formatted()).font(.system(size: 12)).foregroundStyle(Palette.muted)
                            }.frame(maxWidth: .infinity, alignment: .leading)
                        }.buttonStyle(.plain)
                        Button(role: .destructive) { store.delete(entry) } label: { Image(systemName: "trash") }
                    }
                    if expanded.contains(entry.id) {
                        if entry.kind == "image" {
                            if let url = URL(string: entry.imageURI ?? "") { AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }.frame(height: 220) }
                            ActionButton(title: "Ver resultado") { path.append(.result(entry.imageName ?? "Imagen", entry.verdict == "BCC", entry.confidence ?? 0, entry.rawProbability ?? 0)) }
                            BodyText(text: "Confianza: \(pct(entry.confidence ?? 0))")
                            BodyText(text: "Probabilidad BCC: \(pct(entry.rawProbability ?? 0))")
                            BodyText(text: "Probabilidad No-BCC: \(pct(1 - (entry.rawProbability ?? 0)))")
                        } else {
                            ForEach(Array((entry.images ?? []).enumerated()), id: \.offset) { index, image in
                                VStack(alignment: .leading, spacing: 8) {
                                    Button(image.name) { let key = "\(entry.id)-\(index)"; if expandedImage.contains(key) { expandedImage.remove(key) } else { expandedImage.insert(key) } }
                                    if expandedImage.contains("\(entry.id)-\(index)") {
                                        BodyText(text: probableText(image))
                                        HStack { diagnosisButton("BCC", entry, index); diagnosisButton("NO_BCC", entry, index) }
                                        BodyText(text: "Diagnóstico del doctor: \(image.doctorDiagnosis ?? "Sin seleccionar")")
                                    }
                                }
                            }
                            if entry.validationStatus == "PENDING" {
                                ActionButton(title: "Validar subconjunto") { path.append(.validation(entry.id)) }
                            } else {
                                BodyText(text: "TA \(entry.ta, specifier: "%.1f") % · NFS \(entry.nfs) · PEO \(entry.peo, specifier: "%.1f") %")
                                BodyText(text: "TP \(entry.tp) · TN \(entry.tn) · FP \(entry.fp) · FN \(entry.fn)")
                            }
                        }
                    }
                }
            }
        }.onAppear { store.refreshHistory() }
    }
    /**
     * Actualiza el juicio profesional de una imagen y persiste el evento modificado.
     * Si el índice ya no corresponde a una imagen, el optional chaining deja
     * intacto el arreglo; el almacén conserva el resto del registro.
     */
    private func diagnosisButton(_ value: String, _ entry: HistoryEntry, _ index: Int) -> some View {
        Button(value == "NO_BCC" ? "No-BCC" : value) {
            var updated = entry
            updated.images?[index].doctorDiagnosis = value
            store.update(updated)
        }.buttonStyle(.bordered).tint(entry.images?[index].doctorDiagnosis == value ? Palette.teal : .gray)
    }
}

/**
 * Expone estado del modelo, acciones de instalación/eliminación y leyenda de métricas.
 * El mensaje de descarga se mantiene localmente y las operaciones de modelo se
 * delegan a ModelManager; los errores se muestran sin modificar la instalación.
 */
struct SettingsView: View {
    @EnvironmentObject var store: DermicaStore
    @State private var message = ""
    /**
     * Renderiza controles de configuración y las definiciones métricas visibles.
     * La descarga muestra error local y el borrado elimina archivo y referencia guardada.
     */
    var body: some View {
        Page {
            Heading(text: "Configuración")
            Text("IA").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.text)
            Card { BodyText(text: store.modelAvailable ? "IA lista" : "IA no disponible") }
            ActionButton(title: store.modelAvailable ? "Eliminar IA" : "Descargar IA", icon: store.modelAvailable ? "trash" : "arrow.down.circle", outline: store.modelAvailable, danger: store.modelAvailable) {
                if store.modelAvailable {
                    ModelManager.delete()
                    store.modelAvailable = false
                    UserDefaults.standard.removeObject(forKey: "modelPath")
                }
                else { Task { await download() } }
            }
            Text(message).foregroundStyle(Palette.red)
            Heading(text: "Leyenda de siglas", small: true)
            Card {
                BodyText(text: "TA — Tasa de aciertos: proporción de imágenes clasificadas correctamente.")
                BodyText(text: "NFS — Falsas sospechas: imágenes sin carcinoma reportadas con carcinoma.")
                BodyText(text: "PEO — Errores de omisión: casos con carcinoma no detectados.")
                BodyText(text: "TP — Verdaderos positivos · TN — Verdaderos negativos.")
                BodyText(text: "FP — Falsos positivos · FN — Falsos negativos.")
            }
        }
    }
    /**
     * Descarga la IA y actualiza estado/mensaje según éxito o error.
     * No realiza reintentos propios; ModelManager propaga errores al bloque catch.
     */
    private func download() async {
        do { try await ModelManager.download(); store.modelAvailable = true; message = "" }
        catch { message = error.localizedDescription }
    }
}

/**
 * Carga catálogo remoto y permite descargar/procesar un subconjunto elegible.
 * Conserva estado de carga, error y apertura para bloquear acciones duplicadas;
 * la inferencia individual falla de forma aislada y registra ausencia de salida.
 */
struct SubsetView: View {
    @EnvironmentObject var store: DermicaStore
    @Binding var path: [Route]
    @State private var catalog: [CatalogSubset] = []
    @State private var loading = false
    @State private var error = ""
    @State private var opening: String?
    /**
     * Muestra catálogo y estado, iniciando una consulta al aparecer.
     * La consulta asíncrona actualiza estado observable sin bloquear la composición.
     */
    var body: some View {
        Page {
            Heading(text: "Participar en validación", small: true)
            BodyText(text: "Un profesional de la salud valida subconjuntos con la IA como apoyo para medir su utilidad.")
            if !store.modelAvailable {
                Card { BodyText(text: "No tiene IA instalada"); ActionButton(title: "Descargar IA", icon: "arrow.down.circle") { Task { try? await ModelManager.download(); store.modelAvailable = true } } }
            }
            ActionButton(title: "Refrescar catálogo", icon: "arrow.clockwise", outline: true, disabled: loading) { Task { await refresh() } }
            if loading { ProgressView() }
            if !error.isEmpty { BodyText(text: error).foregroundStyle(Palette.red) }
            if !loading && catalog.isEmpty && error.isEmpty { BodyText(text: "No hay subconjuntos disponibles.") }
            ForEach(catalog) { item in
                let historyItem = store.history.first { $0.kind == "subset" && $0.folderLabel == item.id }
                let label = item.status == "VALIDATED" ? "Validado" : (historyItem != nil ? "En tu historial" : "Disponible")
                Card {
                    BodyText(text: item.id).font(.system(size: 18, weight: .medium))
                    BodyText(text: "\(item.imageCount) imágenes · \(label)")
                    if label == "Disponible" { ActionButton(title: opening == item.id ? "Cargando…" : "Participar", disabled: opening != nil) { Task { await open(item) } } }
                }
            }
        }.task { await refresh() }
    }
    /**
     * Actualiza catálogo remoto e informa errores sin descartar controles de pantalla.
     * Al fallar conserva la lista anterior y restablece el indicador de carga.
     */
    private func refresh() async {
        loading = true; error = ""
        do { catalog = try await store.catalog() } catch { self.error = error.localizedDescription }
        loading = false
    }
    /**
     * Abre manifiesto remoto, crea registro pendiente y navega a juicio profesional.
     * El estado opening se limpia siempre; los errores se muestran sin crear
     * navegación falsa. Descargas/inferencias por imagen se registran separadamente.
     */
    private func open(_ item: CatalogSubset) async {
        opening = item.id; error = ""
        do {
            let entry = try await store.runSubset(item.id)
            path.append(.validation(entry.id))
        } catch { error = error.localizedDescription }
        opening = nil
    }
}

/**
 * Recoge juicios por imagen y transmite selecciones al Worker para validación remota.
 * Carga la entrada del historial por ID, conserva ediciones locales y persiste
 * métricas devueltas; conflicto sin métricas se reporta sin fingir resultado.
 */
struct ValidationView: View {
    @EnvironmentObject var store: DermicaStore
    let historyID: Int
    @Binding var path: [Route]
    @State private var entry: HistoryEntry?
    @State private var expanded: Set<String> = []
    @State private var error = ""
    /**
     * Renderiza imágenes y controles de diagnóstico, cargando historial al iniciar.
     * Si el evento ya no está disponible, la vista presenta estado vacío/error.
     */
    var body: some View {
        Page {
            Heading(text: "Validación del diagnóstico", small: true)
            BodyText(text: "Revisa cada imagen y elige el diagnóstico del doctor. Tus selecciones se envían al servidor para calcular las métricas.")
            if let entry {
                Heading(text: entry.folderLabel ?? "", small: true)
                ForEach(Array((entry.images ?? []).enumerated()), id: \.element.id) { index, image in
                    Card {
                        Button { if expanded.contains(image.id) { expanded.remove(image.id) } else { expanded.insert(image.id) } } label: {
                            HStack { Text(image.name).foregroundStyle(Palette.text); Spacer(); Image(systemName: expanded.contains(image.id) ? "chevron.up" : "chevron.down") }
                        }.buttonStyle(.plain)
                        if expanded.contains(image.id) {
                            if let url = URL(string: image.uri) { AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }.frame(height: 220) }
                            BodyText(text: probableText(image))
                            BodyText(text: "Diagnóstico seleccionado")
                            HStack { diagnosisButton("BCC", index, image); diagnosisButton("NO_BCC", index, image) }
                        }
                    }
                }
                ActionButton(title: entry.validationStatus == "VALIDATED" ? "Subconjunto validado" : "Validar subconjunto", disabled: entry.validationStatus == "VALIDATED" || (entry.images ?? []).contains { $0.doctorDiagnosis == nil }) {
                    Task { await submit() }
                }
            }
            if !error.isEmpty { BodyText(text: error).foregroundStyle(Palette.red) }
        }.task { store.refreshHistory(); entry = store.history.first { $0.id == historyID } }
    }
    /**
     * Actualiza una etiqueta profesional dentro del evento actual y la persiste.
     * Si la entrada ya no está disponible o el índice no existe, no realiza cambios.
     */
    private func diagnosisButton(_ value: String, _ index: Int, _ image: ValidationImage) -> some View {
        Button(value == "BCC" ? "BCC" : "No-BCC") {
            guard var current = entry else { return }
            current.images?[index].doctorDiagnosis = value
            entry = current; store.update(current)
        }.buttonStyle(.bordered).tint(image.doctorDiagnosis == value ? Palette.teal : .gray)
    }
    /**
     * Envía selección completa, asimila métricas y quizá inicia encuesta SUS.
     * Acepta 201 y conflicto con métricas, actualiza la entrada y comunica errores;
     * un conflicto sin métricas no se presenta como resultado válido.
     */
    private func submit() async {
        guard var current = entry else { return }
        do {
            let (status, metrics) = try await store.submit(current)
            if status == 409 && metrics.isEmpty {
                error = "Este subconjunto ya fue validado. El servidor no devolvió métricas."
                return
            }
            current.validationStatus = "VALIDATED"
            /**
             * Extrae una métrica numérica JSON y usa cero si falta o tiene tipo incompatible.
             * La conversión NSNumber cubre valores numéricos del objeto JSON.
             */
            func number(_ key: String) -> Double { (metrics[key] as? NSNumber)?.doubleValue ?? 0 }
            current.ta = number("ta"); current.nfs = Int(number("nfs")); current.peo = number("peo")
            current.tp = Int(number("tp")); current.tn = Int(number("tn")); current.fp = Int(number("fp")); current.fn = Int(number("fn"))
            entry = current; store.update(current)
            if !UserDefaults.standard.bool(forKey: "surveyCompleted") { path.append(.survey) }
        } catch { error = error.localizedDescription }
    }
}

/**
 * Recoge diez respuestas SUS y nombre o anonimato, y las transmite al Worker.
 * Valida estado antes de habilitar envío; la encuesta solo se marca completada
 * con HTTP 201 y conserva el formulario si falla la petición.
 */
struct SurveyView: View {
    @EnvironmentObject var store: DermicaStore
    @Binding var path: [Route]
    @State private var name = ""
    @State private var anonymous = false
    @State private var scores = Array(repeating: 0, count: 10)
    @State private var error = ""
    @State private var sending = false
    private let questions = ["Me gustaría usar esta herramienta frecuentemente.", "Considero que esta herramienta es innecesariamente compleja.", "Considero que la herramienta es fácil de usar.", "Considero necesario el apoyo de personal experto para poder utilizar esta herramienta.", "Considero que las funciones de la herramienta están bien integradas.", "Considero que la herramienta presenta muchas contradicciones.", "Imagino que la mayoría de las personas aprenderían a usar esta herramienta rápidamente.", "Considero que el uso de esta herramienta es tedioso.", "Me sentí muy confiado al usar la herramienta.", "Necesité saber bastantes cosas antes de poder empezar a usar esta herramienta."]
    /**
     * Renderiza preguntas, controles de escala y botón condicionado a respuestas válidas.
     * Las selecciones permanecen en estado de vista y se conservan ante errores.
     */
    var body: some View {
        Page {
            Heading(text: "Cuestionario de usabilidad (SUS)", small: true)
            BodyText(text: "Escala: 1 = Totalmente en desacuerdo · 5 = Totalmente de acuerdo")
            TextField("Nombre", text: $name).textFieldStyle(.roundedBorder).disabled(anonymous)
            Toggle("Registrarme como anónimo", isOn: $anonymous).tint(Palette.teal).onChange(of: anonymous) { _, value in if value { name = "" } }
            ForEach(questions.indices, id: \.self) { index in
                VStack(alignment: .leading, spacing: 8) {
                    BodyText(text: "\(index + 1). \(questions[index])")
                    HStack { ForEach(1...5, id: \.self) { score in
                        Button("\(score)") { scores[index] = score }.frame(width: 42, height: 42).background(scores[index] == score ? Palette.teal : Palette.card).foregroundStyle(scores[index] == score ? Color.white : Palette.text).clipShape(Circle()).overlay(Circle().stroke(Palette.teal))
                    } }
                }
            }
            if !error.isEmpty { BodyText(text: error).foregroundStyle(Palette.red) }
            ActionButton(title: sending ? "Enviando…" : "Enviar", disabled: sending || scores.contains(0) || (!anonymous && name.trimmingCharacters(in: .whitespaces).isEmpty)) { Task { await send() } }
        }
    }
    /**
     * Construye payload identificado/anónimo, envía encuesta y navega al completar.
     * Solo HTTP 201 marca la encuesta completada; errores de red/servidor se
     * muestran y las puntuaciones permanecen en el estado de la vista.
     */
    private func send() async {
        sending = true
        do {
            let payload: [String: Any] = ["name": anonymous ? NSNull() : name.trimmingCharacters(in: .whitespaces), "anonymous": anonymous, "scores": scores, "triggerType": "subset", "appVersion": "0.0.1", "consentVersion": consentVersion]
            var request = URLRequest(url: DermicaStore.baseURL.appending(path: "/survey"))
            request.httpMethod = "POST"; request.setValue("application/json", forHTTPHeaderField: "Content-Type"); request.httpBody = try JSONSerialization.data(withJSONObject: payload)
            let (_, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 201 else { throw APIError.message("No se pudo enviar la encuesta.") }
            UserDefaults.standard.set(true, forKey: "surveyCompleted")
            if path.last == .survey { path.removeLast() }
        } catch { self.error = error.localizedDescription }
        sending = false
    }
}

/**
 * Convierte una probabilidad fraccional a porcentaje con una cifra decimal.
 * No recorta valores fuera de [0,1]; se espera que el resultado provenga del modelo.
 */
private func pct(_ value: Double) -> String { String(format: "%.1f %%", value * 100) }

/**
 * Devuelve texto de probabilidad para la clase propuesta por el modelo o aviso de ausencia.
 * Usa probabilidad cruda BCC o su complemento para No-BCC; los valores opcionales
 * ausentes producen «Sin salida de la IA». No valida finitud ni rango, por lo
 * que el llamador debe entregar datos válidos del ejecutor.
 */
private func probableText(_ image: ValidationImage) -> String {
    guard let diagnosis = image.modelDiagnosis, let probability = image.rawProbability else { return "Sin salida de la IA" }
    let likely = diagnosis == "BCC" ? probability : 1 - probability
    return "Es probable que sea \(diagnosis == "BCC" ? "BCC" : "No-BCC") en un \(String(format: "%.1f", likely * 100)) %"
}

