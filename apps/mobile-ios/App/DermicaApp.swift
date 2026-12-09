import SwiftUI
import UIKit

@main
/**
 * Punto de entrada SwiftUI que crea el almacén compartido para la escena.
 * StateObject conserva una sola instancia del almacén durante la vida de la app.
 */
struct DermicaApp: App {
    @StateObject private var store = DermicaStore()
    var body: some Scene {
        WindowGroup { RootView().environmentObject(store).preferredColorScheme(nil) }
    }
}

/**
 * Selecciona consentimiento o interfaz principal según aceptación persistida.
 * También aplica tinte común y solicita orientación vertical al aparecer.
 */
struct RootView: View {
    @EnvironmentObject var store: DermicaStore
    var body: some View {
        Group {
            if !store.accepted { ConsentView() }
            else { MainView() }
        }
        .tint(Palette.teal)
        .onAppear { AppOrientation.lockPortrait() }
    }
}

/**
 * Paleta dinámica y colores compartidos por las pantallas.
 * El color de marca responde al modo del sistema y los demás roles usan colores adaptativos.
 */
enum Palette {
    static let teal = Color(uiColor: UIColor { traits in
        let rgb: UInt = traits.userInterfaceStyle == .dark ? 0x14B8A6 : 0x0F766E
        return UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
    })
    static let lightPrimary = Color(hex: 0x0F766E)
    static let surface = Color(uiColor: .systemBackground)
    static let card = Color(uiColor: .secondarySystemBackground)
    static let text = Color.primary
    static let muted = Color.secondary
    static let red = Color(hex: 0xB91C1C)
}

extension Color {
    /**
     * Construye un color opaco sRGB a partir de un entero RGB hexadecimal.
     * Extrae canales de ocho bits y normaliza cada uno al intervalo [0,1].
     */
    init(hex: UInt) { self.init(.sRGB, red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255, opacity: 1) }
}

enum AppOrientation {
    /**
     * Solicita orientación vertical al dispositivo y al controlador de navegación.
     * Usa la API de dispositivo y pide al controlador que vuelva a consultar
     * orientación; no conserva una preferencia independiente en la aplicación.
     */
    static func lockPortrait() {
        UIDevice.current.setValue(UIInterfaceOrientation.portrait.rawValue, forKey: "orientation")
        UINavigationController.attemptRotationToDeviceOrientation()
    }
}

struct Page<Content: View>: View {
    @ViewBuilder var content: Content
    /**
     * Compone contenido desplazable con ancho máximo legible y fondo de aplicación.
     * El contenido genérico se centra y limita a 520 puntos, manteniendo el fondo
     * extendido bajo las áreas seguras.
     */
    var body: some View {
        ScrollView { VStack(alignment: .leading, spacing: 12) { content }.padding(20).frame(maxWidth: 520).frame(maxWidth: .infinity, alignment: .center) }
            .background(Palette.surface.ignoresSafeArea())
    }
}

struct Heading: View {
    let text: String
    var small = false
    /**
     * Renderiza título normal o compacto con color primario.
     * La bandera small altera tamaño/peso, no el texto ni su accesibilidad.
     */
    var body: some View { Text(text).font(small ? .system(size: 18, weight: .medium) : .system(size: 28, weight: .regular)).foregroundStyle(Palette.teal) }
}

struct BodyText: View {
    let text: String
    /**
     * Presenta texto de cuerpo con interlineado y color de contenido.
     * El valor se conserva literalmente y permite selección según comportamiento
     * estándar de Text de SwiftUI.
     */
    var body: some View { Text(text).font(.system(size: 14)).lineSpacing(2).foregroundStyle(Palette.text) }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    /**
     * Encapsula contenido en superficie con borde, esquinas redondeadas y sombra ligera.
     * El contenido conserva alineación principal y se expande hasta el ancho
     * disponible, sin imponer altura fija.
     */
    var body: some View { VStack(alignment: .leading, spacing: 8) { content }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Palette.card).clipShape(RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.secondary.opacity(0.25), lineWidth: 0.5)).shadow(color: .black.opacity(0.08), radius: 2) }
}

struct ActionButton: View {
    let title: String
    var icon: String? = nil
    var outline = false
    var disabled = false
    var danger = false
    var action: () -> Void
    private var ink: Color { danger ? Palette.red : Palette.teal }
    /**
     * Renderiza botón primario, delineado o de peligro y propaga su acción al pulsar.
     * El estado disabled bloquea interacción y reduce opacidad; el estilo outline
     * deja transparente el fondo, y danger cambia el color de énfasis.
     */
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let icon { Image(systemName: icon).font(.system(size: 18)) }
                Text(title).font(.system(size: 14, weight: .medium))
            }.frame(maxWidth: .infinity, minHeight: 40).foregroundStyle(outline ? ink : Color.white).background(outline ? Color.clear : ink).clipShape(Capsule()).overlay(Capsule().stroke(ink, lineWidth: 1))
        }.disabled(disabled).opacity(disabled ? 0.45 : 1)
    }
}

struct Disclaimer: View {
    /**
     * Muestra la advertencia de que la app apoya, pero no sustituye, valoración médica.
     * El texto fijo se presenta dentro de una tarjeta y no depende de estado externo.
     */
    var body: some View { Card { BodyText(text: "Esta aplicación apoya la decisión médica; no sustituye el diagnóstico profesional.").font(.system(size: 12)) } }
}

struct MainView: View {
    @EnvironmentObject var store: DermicaStore
    @State private var path: [Route] = []
    @State private var tab: Tab = .home
    /**
     * Mantiene navegación por rutas y barra inferior disponible solo en raíz.
     * Cambiar de pestaña limpia rutas secundarias para impedir acumular flujos
     * ajenos a la nueva sección principal.
     */
    var body: some View {
        NavigationStack(path: $path) {
            tabView
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .subset: SubsetView(path: $path)
                    case .validation(let id): ValidationView(historyID: id, path: $path)
                    case .survey: SurveyView(path: $path)
                    case .result(let name, let bcc, let confidence, let probability): ResultView(name: name, bcc: bcc, confidence: confidence, probability: probability)
                    }
                }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { if path.isEmpty { tabBar } }
        .onChange(of: tab) { _, _ in path = [] }
    }
    /**
     * Selecciona la vista raíz correspondiente a la pestaña activa.
     * La selección es exhaustiva para los tres casos de Tab.
     */
    @ViewBuilder private var tabView: some View {
        switch tab {
        case .home: HomeView(path: $path)
        case .history: HistoryView(path: $path)
        case .settings: SettingsView()
        }
    }
    /**
     * Compone los tres accesos principales de navegación.
     * La barra se muestra solo cuando la pila está en su raíz.
     */
    private var tabBar: some View {
        HStack {
            tabItem(.home, "house", "Inicio")
            tabItem(.history, "clock.arrow.circlepath", "Historial")
            tabItem(.settings, "gearshape", "Configuración")
        }.frame(height: 80).background(Palette.card).overlay(alignment: .top) { Divider() }
    }
    /**
     * Crea un botón de pestaña con estado visual y rasgo accesible de selección.
     * Al pulsarlo actualiza el tab; color y trait indican cuál está activa.
     */
    private func tabItem(_ item: Tab, _ icon: String, _ title: String) -> some View {
        Button { tab = item } label: {
            VStack(spacing: 2) { Image(systemName: icon).font(.system(size: 23)); Text(title).font(.system(size: 12, weight: .medium)) }
                .foregroundStyle(tab == item ? Palette.teal : Palette.muted).frame(maxWidth: .infinity, minHeight: 56)
        }.accessibilityAddTraits(tab == item ? .isSelected : [])
    }
}

enum Tab { case home, history, settings }
enum Route: Hashable { case subset, validation(Int), survey, result(String, Bool, Double, Double) }

