import Foundation
import CoreGraphics
import ImageIO
import UIKit
#if canImport(ONNXRuntime)
import ONNXRuntime
#endif

/**
 * Resultado de inferencia binaria con probabilidad BCC y propiedades derivadas.
 * El umbral se fija en 0,91; confidence usa el máximo entre BCC y su complemento,
 * por lo que representa la probabilidad de la clase seleccionada.
 */
struct Prediction {
    let probabilityBCC: Double
    /**
     * Clasifica BCC al alcanzar el umbral.
     * La propiedad deriva el veredicto de probabilityBCC sin calibrarla de nuevo.
     */
    var verdict: String { probabilityBCC >= 0.91 ? "BCC" : "NO_BCC" }
    /**
     * Devuelve la probabilidad de la clase más probable en un problema binario.
     * El máximo compara BCC con su complemento y se usa como nivel de confianza.
     */
    var confidence: Double { max(probabilityBCC, 1 - probabilityBCC) }
}








/**
 * Ejecuta inferencia con el modelo local usando ONNX Runtime cuando está enlazado.
 * Mantiene una única sesión compartida y preprocesa las imágenes a RGB normalizado
 * FP16; si falta el runtime o el modelo, devuelve errores funcionales al llamador.
 */
final class ModelRunner {
    /**
     * Instancia compartida usada por los flujos de inferencia de la aplicación.
     * El inicializador privado impide crear ejecutores independientes.
     */
    static let shared = ModelRunner()
    /**
     * Obtiene la ruta persistida del modelo y la representa como URL local.
     * Devuelve nil cuando no hay ruta almacenada; la existencia se comprueba al inferir.
     */
    static var installedModelURL: URL? {
        guard let path = UserDefaults.standard.string(forKey: "modelPath") else { return nil }
        return URL(fileURLWithPath: path)
    }
    /**
     * Restringe la creación para preservar el singleton `shared`.
     * No asigna estado; la única instancia se construye en la propiedad estática.
     */
    private init() {}

#if canImport(ONNXRuntime)
    private var cachedSessionPath: String?
    private var cachedSession: ORTSession?
    private var cachedEnv: ORTEnv?

    /**
     * Devuelve la sesión ONNX asociada a la ruta o crea y almacena una nueva.
     * Reutiliza sesión solo cuando coincide la ruta; al cambiarla reemplaza
     * referencias de sesión y entorno. Los fallos de inicialización se propagan,
     * y este tipo no expone cierre explícito de recursos.
     */
    private func session(for modelURL: URL) throws -> ORTSession {
        if cachedSessionPath == modelURL.path, let cachedSession {
            return cachedSession
        }
        let env = try ORTEnv(loggingLevel: .warning)
        let options = try ORTSessionOptions()
        let session = try ORTSession(env: env, modelPath: modelURL.path, sessionOptions: options)
        cachedEnv = env
        cachedSession = session
        cachedSessionPath = modelURL.path
        return session
    }

    /**
     * Ejecuta tensor FP16 NCHW y convierte logits a probabilidad de BCC.
     * Usa el primer nombre de entrada/salida disponible y softmax estabilizado;
     * exige nombres y al menos dos valores de salida, interpretando el índice cero
     * como BCC. Errores ONNX o de forma se propagan.
     */
    private func probabilityBCC(from session: ORTSession, chw: [UInt16]) throws -> Double {
        guard let inputName = session.inputNames.first,
              let outputName = session.outputNames.first else {
            throw APIError.message("La IA instalada no expone entrada/salida válida.")
        }
        let shape: [NSNumber] = [1, 3, 224, 224]
        let inputData = chw.withUnsafeBytes { Data($0) }
        let input = try ORTValue(tensorWithData: inputData, elementType: .float16, shape: shape, options: nil)
        let outputs = try session.run(withInputs: [inputName: input], outputNames: [outputName], runOptions: nil)
        guard let output = outputs[outputName] else {
            throw APIError.message("La IA no devolvió salida.")
        }
        let logits = try output.tensorFloat16Data().map { $0.floatValue }
        guard logits.count >= 2 else {
            throw APIError.message("La IA devolvió una salida inesperada.")
        }
        let maxLogit = max(logits[0], logits[1])
        let exp0 = exp(Double(logits[0] - maxLogit))
        let exp1 = exp(Double(logits[1] - maxLogit))
        return exp0 / (exp0 + exp1)
    }
#endif

    /**
     * Decodifica imagen, normaliza a tensor CHW FP16 de 224×224 y ejecuta inferencia.
     * Rechaza bytes no decodificables, contexto gráfico no disponible y modelo
     * inexistente; la normalización usa medias/desviaciones fijas. Traduce fallos
     * ONNX a APIError y falla explícitamente si el runtime no está enlazado.
     */
    func predict(data: Data) throws -> Prediction {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw APIError.message("No se pudo decodificar la imagen dermatoscópica.")
        }
        let width = 224, height = 224
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        guard let context = CGContext(data: &rgba, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw APIError.message("No se pudo preparar la imagen.")
        }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        
        var chw = [UInt16](repeating: 0, count: 3 * width * height)
        let mean: [Float] = [0.485, 0.456, 0.406]
        let std: [Float] = [0.229, 0.224, 0.225]
        for y in 0..<height { for x in 0..<width {
            let pixel = (y * width + x) * 4
            for channel in 0..<3 {
                let normalized = (Float(rgba[pixel + channel]) / 255 - mean[channel]) / std[channel]
                chw[channel * width * height + y * width + x] = Float16(normalized).bitPattern
            }
        }}
        guard let modelURL = Self.installedModelURL, FileManager.default.fileExists(atPath: modelURL.path) else {
            throw APIError.message("No tiene IA instalada")
        }
#if canImport(ONNXRuntime)
        do {
            let session = try self.session(for: modelURL)
            return Prediction(probabilityBCC: try probabilityBCC(from: session, chw: chw))
        } catch let error as APIError {
            throw error
        } catch {
            throw APIError.message("No se pudo ejecutar la IA: \(error.localizedDescription)")
        }
#else
        throw APIError.message("Falta el paquete ONNX Runtime en el proyecto de Xcode.")
#endif
    }
}


