/**
 * Identificador que invalida consentimientos guardados cuando cambia la constancia.
 * Debe permanecer sincronizado con las copias de consentimiento y el payload
 * enviado a servicios.
 */
export const CONSENT_VERSION = 'formal-2026-12-08-v1';

/**
 * Forma serializable de una sección con título opcional y párrafos visibles.
 * Cada cadena de paragraphs se presenta como bloque independiente en pantalla.
 */
export type ConsentSection = {title?: string; paragraphs: string[]};

/**
 * Texto visible de la constancia dividido para presentación desplazable.
 * Incluye objeto, responsabilidades, tratamiento de imágenes, encuesta/datos,
 * voluntariedad, limitaciones y aceptación; el contenido se muestra sin
 * transformación, por lo que la versión debe cambiar con cualquier edición.
 */
export const CONSENT_SECTIONS: ConsentSection[] = [
  {
    title: 'CONSTANCIA DE AUTORIZACIÓN PARA EL USO DE LA APLICACIÓN DE APOYO AL TAMIZAJE DE CARCINOMA BASOCELULAR',
    paragraphs: [
      'Por medio de la presente, la persona usuaria declara que ha leído íntegramente esta constancia, que comprende su contenido y que acepta sus términos en los siguientes alcances. Si no está de acuerdo con alguno de ellos, deberá seleccionar la opción de no aceptación y no podrá utilizar la aplicación.',
    ],
  },
  {
    title: 'I. Objeto y naturaleza de la aplicación',
    paragraphs: [
      'La aplicación es una herramienta tecnológica de apoyo al tamizaje de imágenes dermatoscópicas, orientada a la detección sugestiva de carcinoma basocelular (BCC). Su finalidad es apoyar el trabajo del personal de salud y la investigación sobre usabilidad de sistemas de apoyo diagnóstico. La aplicación no emite diagnósticos, no sustituye la valoración de un profesional de la salud y no constituye, por sí misma, una indicación terapéutica.',
    ],
  },
  {
    title: 'II. Uso exclusivamente médico y responsabilidad profesional',
    paragraphs: [
      'Los resultados mostrados por la aplicación tienen carácter orientativo y deben ser interpretados por personal sanitario capacitado, en conjunto con la historia clínica, la exploración física y los estudios complementarios que correspondan. Ninguna conducta clínica deberá adoptarse únicamente con fundamento en la salida de esta herramienta. Ante cualquier hallazgo dudoso o preocupante, la persona usuaria deberá acudir a un especialista.',
      'Como todo sistema de apoyo, la aplicación puede producir resultados incorrectos, tanto falsos positivos como falsos negativos. Su uso no reemplaza el juicio clínico profesional ni los métodos diagnósticos establecidos.',
    ],
  },
  {
    title: 'III. Tratamiento de las imágenes: procesamiento local',
    paragraphs: [
      'Las imágenes dermatoscópicas seleccionadas o capturadas por la persona usuaria se procesan íntegramente dentro del dispositivo. Las imágenes no se envían a ningún servidor en línea ni se transfieren a terceros en ningún momento.',
      'La única comunicación con el servidor consiste en la descarga previa de la IA de apoyo, cuando la persona usuaria la solicita expresamente, y en el envío de las respuestas del cuestionario de usabilidad, en los términos del numeral siguiente. Las imágenes permanecen en el almacenamiento local del dispositivo y solo se conservan en el historial de la aplicación en ese mismo equipo, salvo que la persona usuaria decida compartirlas por medios ajenos a la aplicación.',
    ],
  },
  {
    title: 'IV. Encuesta de usabilidad y datos personales',
    paragraphs: [
      'Después de la primera evaluación realizada con la aplicación, se solicita responder un cuestionario de usabilidad de diez preguntas, con escala de 1 a 5. La persona participante podrá registrar su nombre o participar de forma anónima. En caso de anonimato, sus respuestas no podrán asociarse a su identidad.',
      'Únicamente se transmitirán y almacenarán los siguientes datos: el nombre, solo si la persona decide proporcionarlo; la condición de participación anónima o identificada; las diez respuestas del cuestionario; la fecha y hora de envío; el tipo de evaluación realizada; y la versión de la aplicación y de esta constancia. Dichos datos se almacenarán en un servicio de base de datos en la nube, con acceso restringido al equipo investigador, y se destinarán exclusivamente al análisis de usabilidad en un grupo reducido de participantes, estimado en treinta personas.',
      'Los datos recopilados no serán vendidos ni cedidos a terceros con fines comerciales. Los resultados del estudio se presentarán de forma agregada y sin datos que permitan la identificación directa de las personas participantes, salvo autorización expresa en contrario.',
    ],
  },
  {
    title: 'V. Voluntariedad, derechos y conservación de los datos',
    paragraphs: [
      'La participación en la encuesta es voluntaria. Quien decide no completarla puede cerrar la aplicación en cualquier momento, en cuyo caso no se enviará ninguna respuesta y los datos ingresados en el formulario local serán descartados.',
      'Quien haya enviado el cuestionario con su nombre podrá ejercer sus derechos de acceso, rectificación, cancelación y oposición escribiendo a los autores de la aplicación por los canales previstos. Si la participación fue anónima, al no existir vínculo con la identidad, no será posible localizar ni eliminar registros individuales.',
      'Los datos se conservarán durante el plazo necesario para cumplir la finalidad del estudio desde la finalización del estudio y, vencido ese plazo, serán eliminados de forma segura.',
    ],
  },
  {
    title: 'VI. Limitaciones de la herramienta',
    paragraphs: [
      'La aplicación constituye un prototipo de investigación y no es un dispositivo médico certificado. No ha sido validada para reemplazar métodos diagnósticos establecidos, como la dermatoscopia especializada o el estudio histopatológico, ni para su uso autónomo sin supervisión profesional. La IA de apoyo fue desarrollada con conjuntos de imágenes de referencia, por lo que su desempeño puede variar en poblaciones, equipos de captura o condiciones distintas de las evaluadas en el estudio.',
    ],
  },
  {
    title: 'VII. Declaración de aceptación',
    paragraphs: [
      'Al marcar la casilla de lectura y pulsar «Acepto», la persona usuaria declara que ha leído y comprendido la totalidad de esta constancia; que entiende que la aplicación es exclusivamente de apoyo al tamizaje y no un diagnóstico; que comprende que sus imágenes se procesan únicamente en el dispositivo y no se envían a servidores en línea; y que autoriza el envío y almacenamiento de las respuestas del cuestionario de usabilidad en los términos descritos, cuando decida completarlo.',
    ],
  },
  {
    title: 'Autores de la aplicación',
    paragraphs: [
      'MEZA CORDOVA ARYEL ORLANDO',
      'MUGA PONCE FRANCO NICOLAS',
    ],
  },
];

