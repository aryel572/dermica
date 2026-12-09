
import {computeSubsetMetrics, ConfusionTotals, SubsetMetrics} from './subsetMetrics';

/**
 * Clases admitidas para referencia oficial y juicio profesional.
 * Ambos valores se usan para contar la matriz binaria.
 */
export type Diagnosis = 'BCC' | 'NO_BCC';
/**
 * Datos de una imagen en el flujo de validación humana.
 * La URI local permite presentación, y los diagnósticos nulos expresan ausencia
 * explícita de salida del modelo, referencia oficial o decisión profesional.
 */
export type ValidationImage = {
  id: string;
  name: string;
  uri: string;
  modelDiagnosis: Diagnosis | null;
  officialDiagnosis: Diagnosis | null;
  doctorDiagnosis: Diagnosis | null;
  rawProbability?: number | null;
};
/**
 * Conjunto de imágenes que se valida como una unidad lógica.
 * Los identificadores remotos e históricos son opcionales para admitir tanto
 * carpetas locales como subconjuntos descargados del catálogo.
 */
export type ValidationGroup = {folderLabel: string; subsetId?: string; images: ValidationImage[]; historyId?: number};
/**
 * Resumen calculado frente a etiquetas oficiales.
 * processed y excluded distinguen casos comparables de metadatos ausentes;
 * modelFailures se informa aparte y no modifica la matriz profesional.
 */
export type DoctorValidationResult = {
  folderLabel: string;
  totalImages: number;
  processed: number;
  excluded: number;
  modelFailures: number;
  totals: ConfusionTotals;
  metrics: SubsetMetrics;
};
/**
 * Resultado calculado junto con la confirmación de persistencia del historial.
 * `historySaved` informa al llamador si el evento se guardó localmente.
 */
export type SavedValidationResult = DoctorValidationResult & {historySaved: boolean};

/**
 * Comprueba si cada imagen de un grupo recibió un juicio explícito del profesional.
 * Una lista vacía no es validable, y el diagnóstico nulo se considera pendiente;
 * la función no exige por sí sola que existan etiquetas oficiales ni salida del
 * modelo, pues esos casos se contabilizan como exclusión/fallo por separado.
 */
export function canValidateDoctorSubset(images: ValidationImage[]): boolean {
  
  return images.length > 0 && images.every(image => image.doctorDiagnosis !== null);
}

/**
 * Convierte una clase y su probabilidad BCC en un texto probabilístico legible.
 * Rechaza clase desconocida, valor no numérico, infinito y probabilidades fuera
 * de [0,1], devolviendo el mensaje de ausencia de salida IA. Para No-BCC calcula
 * el complemento de la probabilidad BCC. No modifica ni calibra la predicción.
 */
export function probableDiagnosisText(diagnosis: Diagnosis | null, rawProbability: number | null | undefined): string {
  
  if ((diagnosis !== 'BCC' && diagnosis !== 'NO_BCC') || typeof rawProbability !== 'number' ||
      !Number.isFinite(rawProbability) || rawProbability < 0 || rawProbability > 1) return 'Sin salida de la IA';
  const probability = diagnosis === 'BCC' ? rawProbability : 1 - rawProbability;
  return `Es probable que sea ${diagnosis === 'BCC' ? 'BCC' : 'No-BCC'} en un ${(probability * 100).toFixed(1)} %`;
}

/**
 * Calcula acuerdo del profesional con referencia oficial y resume fallos de IA.
 * Exige diagnóstico profesional para todas las imágenes; omite del cómputo las
 * que carecen de etiqueta oficial y cuenta aparte las salidas IA nulas. Devuelve
 * matriz TP/TN/FP/FN, cantidad procesada/excluida y métricas derivadas. La IA no
 * determina aquí la matriz: se compara el juicio profesional con la referencia.
 */
export function calculateDoctorValidation(group: ValidationGroup): DoctorValidationResult {
  
  if (!canValidateDoctorSubset(group.images)) {
    throw new Error('Selecciona el diagnóstico del doctor para todas las imágenes.');
  }
  let tp = 0, tn = 0, fp = 0, fn = 0, excluded = 0;
  const modelFailures = group.images.filter(image => image.modelDiagnosis === null).length;
  for (const image of group.images) {
    if (!image.officialDiagnosis) {
      excluded++;
      continue;
    }
    const officialBcc = image.officialDiagnosis === 'BCC';
    const doctorBcc = image.doctorDiagnosis === 'BCC';
    if (officialBcc && doctorBcc) tp++;
    else if (!officialBcc && !doctorBcc) tn++;
    else if (doctorBcc) fp++;
    else fn++;
  }
  const totals = {tp, tn, fp, fn};
  return {
    folderLabel: group.folderLabel,
    totalImages: group.images.length,
    processed: tp + tn + fp + fn,
    excluded,
    modelFailures,
    totals,
    metrics: computeSubsetMetrics(totals),
  };
}
