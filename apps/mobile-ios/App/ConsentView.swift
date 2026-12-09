import SwiftUI

/**
 * Versión que distingue la constancia vigente de aceptaciones guardadas previamente.
 * Debe actualizarse cuando cambie el contenido que la persona acepta.
 */
let consentVersion = "formal-2026-12-08-v1"
/**
 * Secciones visibles de la autorización, conservadas como título y párrafos para renderizado.
 * El orden del arreglo define el orden de lectura en la pantalla.
 */
let consentSections: [(String, [String])] = [
("CONSTANCIA DE AUTORIZACIÓN PARA EL USO DE LA APLICACIÓN DE APOYO AL TAMIZAJE DE CARCINOMA BASOCELULAR", ["Por medio de la presente, la persona usuaria declara que ha leído íntegramente esta constancia, que comprende su contenido y que acepta sus términos en los siguientes alcances. Si no está de acuerdo con alguno de ellos, deberá seleccionar la opción de no aceptación y no podrá utilizar la aplicación."]),
("I. Objeto y naturaleza de la aplicación", ["La aplicación es una herramienta tecnológica de apoyo al tamizaje de imágenes dermatoscópicas, orientada a la detección sugestiva de carcinoma basocelular (BCC). Su finalidad es apoyar el trabajo del personal de salud y la investigación sobre usabilidad de sistemas de apoyo diagnóstico. La aplicación no emite diagnósticos, no sustituye la valoración de un profesional de la salud y no constituye, por sí misma, una indicación terapéutica."]),
("II. Uso exclusivamente médico y responsabilidad profesional", ["Los resultados mostrados por la aplicación tienen carácter orientativo y deben ser interpretados por personal sanitario capacitado, en conjunto con la historia clínica, la exploración física y los estudios complementarios que correspondan. Ninguna conducta clínica deberá adoptarse únicamente con fundamento en la salida de esta herramienta. Ante cualquier hallazgo dudoso o preocupante, la persona usuaria deberá acudir a un especialista.", "Como todo sistema de apoyo, la aplicación puede producir resultados incorrectos, tanto falsos positivos como falsos negativos. Su uso no reemplaza el juicio clínico profesional ni los métodos diagnósticos establecidos."]),
("III. Tratamiento de las imágenes: procesamiento local", ["Las imágenes dermatoscópicas seleccionadas o capturadas por la persona usuaria se procesan íntegramente dentro del dispositivo. Las imágenes no se envían a ningún servidor en línea ni se transfieren a terceros en ningún momento.", "La única comunicación con el servidor consiste en la descarga previa de la IA de apoyo, cuando la persona usuaria la solicita expresamente, y en el envío de las respuestas del cuestionario de usabilidad, en los términos del numeral siguiente. Las imágenes permanecen en el almacenamiento local del dispositivo y solo se conservan en el historial de la aplicación en ese mismo equipo, salvo que la persona usuaria decida compartirlas por medios ajenos a la aplicación."]),
("IV. Encuesta de usabilidad y datos personales", ["Después de la primera evaluación realizada con la aplicación, se solicita responder un cuestionario de usabilidad de diez preguntas, con escala de 1 a 5. La persona participante podrá registrar su nombre o participar de forma anónima. En caso de anonimato, sus respuestas no podrán asociarse a su identidad.", "Únicamente se transmitirán y almacenarán los siguientes datos: el nombre, solo si la persona decide proporcionarlo; la condición de participación anónima o identificada; las diez respuestas del cuestionario; la fecha y hora de envío; el tipo de evaluación realizada; y la versión de la aplicación y de esta constancia. Dichos datos se almacenarán en un servicio de base de datos en la nube, con acceso restringido al equipo investigador, y se destinarán exclusivamente al análisis de usabilidad en un grupo reducido de participantes, estimado en treinta personas.", "Los datos recopilados no serán vendidos ni cedidos a terceros con fines comerciales. Los resultados del estudio se presentarán de forma agregada y sin datos que permitan la identificación directa de las personas participantes, salvo autorización expresa en contrario."]),
("V. Voluntariedad, derechos y conservación de los datos", ["La participación en la encuesta es voluntaria. Quien decide no completarla puede cerrar la aplicación en cualquier momento, en cuyo caso no se enviará ninguna respuesta y los datos ingresados en el formulario local serán descartados.", "Quien haya enviado el cuestionario con su nombre podrá ejercer sus derechos de acceso, rectificación, cancelación y oposición escribiendo a los autores de la aplicación por los canales previstos. Si la participación fue anónima, al no existir vínculo con la identidad, no será posible localizar ni eliminar registros individuales.", "Los datos se conservarán durante el plazo necesario para cumplir la finalidad del estudio desde la finalización del estudio y, vencido ese plazo, serán eliminados de forma segura."]),
("VI. Limitaciones de la herramienta", ["La aplicación constituye un prototipo de investigación y no es un dispositivo médico certificado. No ha sido validada para reemplazar métodos diagnósticos establecidos, como la dermatoscopia especializada o el estudio histopatológico, ni para su uso autónomo sin supervisión profesional. La IA de apoyo fue desarrollada con conjuntos de imágenes de referencia, por lo que su desempeño puede variar en poblaciones, equipos de captura o condiciones distintas de las evaluadas en el estudio."]),
("VII. Declaración de aceptación", ["Al marcar la casilla de lectura y pulsar «Acepto», la persona usuaria declara que ha leído y comprendido la totalidad de esta constancia; que entiende que la aplicación es exclusivamente de apoyo al tamizaje y no un diagnóstico; que comprende que sus imágenes se procesan únicamente en el dispositivo y no se envían a servidores en línea; y que autoriza el envío y almacenamiento de las respuestas del cuestionario de usabilidad en los términos descritos, cuando decida completarlo."]),
("Autores de la aplicación", ["MEZA CORDOVA ARYEL ORLANDO", "MUGA PONCE FRANCO NICOLAS"])
]

/**
 * Presenta la autorización completa y exige marcar lectura antes de aceptar.
 * El consentimiento se guarda mediante DermicaStore; rechazar cierra el proceso
 * y no registra aceptación. El texto puede seleccionarse y desplazarse en pantalla.
 */
struct ConsentView: View {
    @EnvironmentObject var store: DermicaStore
    @State private var read = false
    /**
     * Compone secciones, casilla de lectura y acciones de aceptar/rechazar.
     * El botón afirmativo depende de read y la alternativa negativa finaliza la app.
     */
    var body: some View {
        VStack(spacing: 12) {
            ScrollView { VStack(alignment: .leading, spacing: 16) {
                ForEach(consentSections.indices, id: \.self) { i in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(consentSections[i].0).font(.system(size: 16, weight: .semibold)).foregroundStyle(Palette.teal)
                        ForEach(consentSections[i].1, id: \.self) { Text($0).font(.system(size: 14)).lineSpacing(3).foregroundStyle(Palette.text).textSelection(.enabled) }
                    }
                }
            }.padding(12) }.overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.secondary.opacity(0.35)))
            Button { read.toggle() } label: {
                HStack(spacing: 10) {
                    Image(systemName: read ? "checkmark.square.fill" : "square").foregroundStyle(Palette.teal).font(.system(size: 22))
                    BodyText(text: "He leído la constancia de autorización")
                    Spacer()
                }
            }.buttonStyle(.plain)
            ActionButton(title: "Acepto", disabled: !read) { store.accept() }
            ActionButton(title: "No acepto", outline: true, danger: true) { exit(0) }
        }.padding(20).background(Palette.surface.ignoresSafeArea())
    }
}

