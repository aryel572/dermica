import Foundation
import CryptoKit

/**
 * Gestiona instalación local del modelo ONNX y su referencia en UserDefaults.
 * El archivo se aloja en Documents y se descarga desde el Worker; la verificación
 * SHA-256 se aplica cuando el manifiesto publica un hash. Si no hay hash publicado,
 * la instalación sigue adelante sin validación criptográfica del contenido.
 */
enum ModelManager {
    /**
     * Resuelve la ruta fija del artefacto instalado dentro del directorio Documents.
     * El nombre constante permite que el ejecutor y el gestor compartan ubicación;
     * acceder a esta propiedad no comprueba existencia ni integridad.
     */
    static var modelURL: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("model.onnx") }
    /**
     * Elimina el archivo local y limpia su ruta persistida, ignorando fallos de borrado.
     * Los errores no interrumpen la interfaz; la ruta guardada se elimina aunque
     * el archivo ya no esté presente.
     */
    static func delete() {
        try? FileManager.default.removeItem(at: modelURL)
        UserDefaults.standard.removeObject(forKey: "modelPath")
    }
    /**
     * Descarga la versión más reciente y escribe el artefacto con reemplazo atómico.
     * Exige metadatos válidos y respuesta HTTP 2xx; verifica SHA-256 solo si el
     * manifiesto publica hash. El cuerpo completo permanece en memoria y los
     * metadatos locales se actualizan después de escribir, mientras errores de red,
     * JSON, integridad o escritura se propagan al llamador.
     */
    static func download() async throws {
        let base = DermicaStore.baseURL
        let infoURL = base.appending(path: "/mobile/models/latest")
        let (infoData, infoResponse) = try await URLSession.shared.data(from: infoURL)
        guard (infoResponse as? HTTPURLResponse)?.statusCode == 200,
              let info = try JSONSerialization.jsonObject(with: infoData) as? [String: Any],
              let version = info["version"] as? String,
              let primary = info["primary"] as? [String: Any],
              let modelPath = primary["path"] as? String else {
            throw APIError.message("El servidor no publicó una IA válida.")
        }
        let encoded = modelPath.split(separator: "/").map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }.joined(separator: "/")
        let (data, response) = try await URLSession.shared.data(from: base.appending(path: "/download/\(encoded)"))
        guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) == true else { throw APIError.message("Descarga fallida.") }
        if let expected = (info["float16_sha256"] as? String) ?? (info["sha256"] as? String) {
            let actual = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            guard actual.lowercased() == expected.lowercased() else { throw APIError.message("La descarga no superó la verificación SHA-256; no se instaló nada.") }
        }
        try data.write(to: modelURL, options: .atomic)
        UserDefaults.standard.set(modelURL.path, forKey: "modelPath")
        UserDefaults.standard.set(version, forKey: "modelVersion")
    }
}

