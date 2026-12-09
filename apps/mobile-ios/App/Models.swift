import Foundation
import SwiftUI

/**
 * Describe una entrada del catálogo remoto que puede mostrarse en la lista de subconjuntos.
 * El identificador sirve como identidad SwiftUI; imageCount y status se decodifican
 * tal como los entrega la API y no reciben validación semántica adicional aquí.
 */
struct CatalogSubset: Decodable, Identifiable {
    let id: String
    let imageCount: Int
    let status: String
}
/**
 * Contiene el identificador y las imágenes declaradas para un subconjunto remoto.
 * La comprobación de que el identificador coincide con la solicitud corresponde
 * al flujo consumidor; la decodificación solo exige el formato declarado.
 */
struct SubsetManifest: Decodable {
    let id: String
    let images: [RemoteImage]
}
/**
 * Metadatos serializados de una imagen descargable en el manifiesto remoto.
 * El tamaño puede faltar y la URL se resuelve contra la base de API al descargar.
 */
struct RemoteImage: Decodable {
    let name: String
    let size_bytes: Int?
    let downloadUrl: String
}
/**
 * Conserva referencias, predicciones y etiquetas profesionales de una imagen.
 * Los diagnósticos opcionales representan ausencia de salida, verdad oficial o
 * juicio; rawProbability solo está disponible cuando hubo inferencia válida.
 */
struct ValidationImage: Identifiable, Codable {
    var id: String
    var name: String
    var uri: String
    var modelDiagnosis: String?
    var officialDiagnosis: String? = nil
    var doctorDiagnosis: String? = nil
    var rawProbability: Double?
}
/**
 * Modelo Codable de historial para eventos individuales o subconjuntos.
 * Los campos opcionales distinguen variantes y las métricas se conservan aun
 * cuando la validación esté pendiente; no se imponen invariantes entre kind y
 * los campos presentes durante la decodificación.
 */
struct HistoryEntry: Identifiable, Codable {
    var id: Int
    var createdAt: Date
    var kind: String
    var folderLabel: String?
    var subsetId: String?
    var imageName: String?
    var verdict: String?
    var confidence: Double?
    var rawProbability: Double?
    var imageURI: String?
    var imageCount: Int
    var excludedCount: Int
    var ta: Double
    var nfs: Int
    var peo: Double
    var tp: Int
    var tn: Int
    var fp: Int
    var fn: Int
    var validationStatus: String?
    var images: [ValidationImage]?
    var modelFailures: Int
    /**
     * Construye un evento de subconjunto pendiente con métricas iniciales vacías.
     * Genera ID/fecha actuales, conserva imágenes y cuenta fallos de modelo; no
     * comprueba que el identificador coincida con los nombres recibidos.
     */
    static func pending(id: String, images: [ValidationImage]) -> HistoryEntry {
        HistoryEntry(id: Int(Date().timeIntervalSince1970 * 1000), createdAt: Date(), kind: "subset", folderLabel: id, subsetId: id, imageName: nil, verdict: nil, confidence: nil, rawProbability: nil, imageURI: nil, imageCount: images.count, excludedCount: 0, ta: 0, nfs: 0, peo: 0, tp: 0, tn: 0, fp: 0, fn: 0, validationStatus: "PENDING", images: images, modelFailures: images.filter { $0.modelDiagnosis == nil }.count)
    }
}

/**
 * Almacén observable de consentimiento, modelo, red e historial local de iOS.
 * Aísla mutaciones de UI en MainActor y persiste historial/preferencias mediante
 * UserDefaults; no sincroniza automáticamente los eventos de historial con el Worker.
 */
@MainActor final class DermicaStore: ObservableObject {
    @Published var accepted = UserDefaults.standard.bool(forKey: "consentAccepted") && UserDefaults.standard.string(forKey: "consentVersion") == consentVersion
    @Published var history: [HistoryEntry] = []
    @Published var modelAvailable = FileManager.default.fileExists(atPath: ModelManager.modelURL.path)
    @Published var busy = false
    @Published var error = ""
    static let baseURL = URL(string: "https://dermica-models.dermica.workers.dev")!
    static let consentVersion = "formal-2026-12-08-v1"
    var consentVersion: String { Self.consentVersion }

    /**
     * Carga el historial local al construir el almacén observable.
     * Consentimiento y presencia de modelo se inicializan desde almacenamiento
     * y sistema de archivos; el estado de la interfaz queda aislado en MainActor.
     */
    init() { history = Self.loadHistory() }
    /**
     * Persiste la versión de consentimiento vigente y actualiza el estado publicado.
     * La operación escribe aceptación y versión antes de publicar accepted en
     * memoria para que la siguiente inicialización pueda verificar ambas.
     */
    func accept() {
        UserDefaults.standard.set(true, forKey: "consentAccepted")
        UserDefaults.standard.set(Self.consentVersion, forKey: "consentVersion")
        accepted = true
    }
    /**
     * Vuelve a cargar eventos locales ordenados por fecha descendente.
     * Sustituye la colección observable completa con el resultado del decodificador.
     */
    func refreshHistory() { history = Self.loadHistory() }
    /**
     * Decodifica historial desde UserDefaults y devuelve vacío si falta o está corrupto.
     * Las entradas válidas se ordenan de más reciente a más antigua; un fallo de
     * lectura/decodificación no se expone a la interfaz ni repara el dato guardado.
     */
    private static func loadHistory() -> [HistoryEntry] {
        guard let data = UserDefaults.standard.data(forKey: "history"),
              let value = try? JSONDecoder().decode([HistoryEntry].self, from: data) else { return [] }
        return value.sorted { $0.createdAt > $1.createdAt }
    }
    /**
     * Serializa el historial completo y lo guarda si la codificación tiene éxito.
     * Un fallo de JSONEncoder se ignora y deja intacto el valor anterior.
     */
    func persist() { if let data = try? JSONEncoder().encode(history) { UserDefaults.standard.set(data, forKey: "history") } }
    /**
     * Inserta el evento más reciente al inicio y persiste inmediatamente.
     * No deduplica identificadores y espera que el llamador proporcione un evento coherente.
     */
    func add(_ item: HistoryEntry) { history.insert(item, at: 0); persist() }
    /**
     * Elimina eventos con el mismo ID y persiste la colección restante.
     * Si no existe coincidencia, la lista se conserva y se vuelve a persistir.
     */
    func delete(_ item: HistoryEntry) { history.removeAll { $0.id == item.id }; persist() }
    /**
     * Vacía exclusivamente el historial local y guarda el estado vacío.
     * No elimina archivos temporales ni entradas de encuestas.
     */
    func clearHistory() { history = []; persist() }
    /**
     * Reemplaza el evento coincidente; si no existe, no modifica ni persiste nada.
     * La identidad se compara por ID y se actualiza solo la primera coincidencia.
     */
    func update(_ item: HistoryEntry) { if let i = history.firstIndex(where: { $0.id == item.id }) { history[i] = item; persist() } }

    /**
     * Obtiene el catálogo de subconjuntos mediante la API configurada.
     * La decodificación y errores de transporte se propagan al llamador.
     */
    func catalog() async throws -> [CatalogSubset] {
        try await request("/subsets")
    }
    /**
     * Solicita el manifiesto de un subconjunto codificando su identificador para ruta.
     * El error de percent-encoding recurre al ID original como alternativa.
     */
    func manifest(_ id: String) async throws -> SubsetManifest {
        try await request("/subsets/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)")
    }
    /**
     * Ejecuta petición GET, valida estado HTTP y decodifica respuesta al tipo solicitado.
     * Los estados fuera de 200..<300 generan APIError y el cuerpo malformado
     * propaga el error de JSONDecoder.
     */
    func request<T: Decodable>(_ path: String) async throws -> T {
        var components = URLComponents(url: Self.baseURL, resolvingAgainstBaseURL: false)!
        components.path = path
        let (data, response) = try await URLSession.shared.data(from: components.url!)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw APIError.http((response as? HTTPURLResponse)?.statusCode ?? -1) }
        return try JSONDecoder().decode(T.self, from: data)
    }
    /**
     * Envía diagnósticos profesionales y devuelve estado HTTP más métricas remotas.
     * Rechaza imágenes sin juicio, acepta 201 y 409, y devuelve métricas vacías
     * en conflicto cuando el servidor no las incluye. Los errores HTTP/red se
     * convierten en APIError y el payload incluye versiones de app/consentimiento.
     */
    func submit(_ entry: HistoryEntry) async throws -> (Int, [String: Any]) {
        var selections: [String: String] = [:]
        for image in entry.images ?? [] {
            guard let diagnosis = image.doctorDiagnosis else { throw APIError.message("Selecciona un diagnóstico para todas las imágenes.") }
            selections[image.name] = diagnosis
        }
        let payload: [String: Any] = ["selections": selections, "appVersion": "0.0.1", "consentVersion": Self.consentVersion]
        let safeID = entry.subsetId?.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ""
        var request = URLRequest(url: Self.baseURL.appending(path: "/subsets/\(safeID)/validations"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? -1
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard status == 201 || status == 409 else {
            if status == 400 { throw APIError.message("La selección no cubre correctamente todas las imágenes.") }
            throw APIError.message(body["detail"] as? String ?? "No se pudo enviar la validación. Comprueba tu conexión.")
        }
        let metrics = body["metrics"] as? [String: Any] ?? [:]
        guard !metrics.isEmpty else {
            if status == 409 { return (status, [:]) }
            throw APIError.message("El servidor no devolvió las métricas de validación.")
        }
        return (status, metrics)
    }
    /**
     * Descarga e infiere imágenes de un subconjunto para crear un evento pendiente.
     * Exige ID de manifiesto coincidente y modelo disponible; cada error individual
     * se convierte en imagen sin diagnóstico y no aborta las demás. Guarda los
     * bytes en archivos temporales, añade el evento y propaga fallos globales de
     * manifiesto o disponibilidad antes de crear el registro.
     */
    func runSubset(_ id: String) async throws -> HistoryEntry {
        let manifest = try await manifest(id)
        guard manifest.id == id else { throw APIError.message("El manifiesto no es válido.") }
        guard modelAvailable else { throw APIError.message("Descarga la IA antes de iniciar la validación.") }
        var images: [ValidationImage] = []
        for (index, remote) in manifest.images.enumerated() {
            let url = URL(string: remote.downloadUrl, relativeTo: Self.baseURL)!.absoluteURL
            do {
                let (data, response) = try await URLSession.shared.data(from: url)
                guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) == true else { throw APIError.message("Descarga fallida.") }
                let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(id)-\(index)-\(remote.name)")
                try data.write(to: file, options: .atomic)
                let result = try ModelRunner.shared.predict(data: data)
                images.append(ValidationImage(id: "\(id):\(index):\(remote.name)", name: remote.name, uri: file.absoluteString, modelDiagnosis: result.probabilityBCC >= 0.91 ? "BCC" : "NO_BCC", rawProbability: result.probabilityBCC))
            } catch {
                images.append(ValidationImage(id: "\(id):\(index):\(remote.name)", name: remote.name, uri: url.absoluteString, modelDiagnosis: nil))
            }
        }
        let pending = HistoryEntry.pending(id: id, images: images)
        add(pending)
        return pending
    }
}
/**
 * Errores funcionales que la capa de red presenta a las pantallas.
 * Distingue códigos HTTP de mensajes específicos y expone ambos mediante
 * LocalizedError; no conserva cuerpo HTTP completo salvo el texto seleccionado.
 */
enum APIError: LocalizedError {
    case http(Int), message(String)
    /**
     * Proporciona mensaje localizado para errores HTTP o errores funcionales.
     * El enum mantiene separados estado numérico y texto de negocio para que
     * la interfaz muestre ambos casos mediante LocalizedError.
     */
    var errorDescription: String? {
        switch self { case .http(let code): return "Error del servidor (\(code))."; case .message(let text): return text }
    }
}

