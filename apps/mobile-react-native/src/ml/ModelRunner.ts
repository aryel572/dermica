/**
 * Clases binarias que la aplicación acepta desde las salidas del modelo.
 * Los nombres forman parte del contrato entre inferencia, historial y pantallas.
 */
export type ModelVerdict = 'BCC' | 'NO_BCC';

/**
 * Resultado de inferencia normalizado para consumo de la interfaz.
 * Las probabilidades representan ambas clases y confidence conserva en este
 * contrato la probabilidad BCC, incluso si el veredicto es NO_BCC.
 */
export type DecodedPrediction = {
  probabilities: { BCC: number; NO_BCC: number };
  verdict: ModelVerdict;
  confidence: number;
};

/**
 * Interfaz común para cargar, ejecutar y liberar motores de inferencia.
 * predictFromPath es opcional porque algunos adaptadores solo reciben bytes;
 * las implementaciones deben rechazar operaciones cuando no hay sesión válida.
 */
export interface ModelRunner {
  load(modelPath: string): Promise<void>;
  predict(image: Uint8Array): Promise<DecodedPrediction>;
  predictFromPath?(pathLocal: string): Promise<DecodedPrediction>;
  release(): Promise<void>;
}

/**
 * Umbral inclusivo usado para clasificar como BCC en el cliente móvil.
 * Un valor exactamente igual se clasifica como positivo.
 */
export const MODEL_THRESHOLD = 0.91;
/**
 * Dimensión cuadrada que espera el tensor de entrada del modelo.
 * El preprocesamiento produce 224×224 píxeles por imagen.
 */
export const MODEL_INPUT_SIZE = 224;
/**
 * Medias RGB de normalización usadas durante el preprocesamiento de imágenes.
 * El orden de canales es rojo, verde y azul.
 */
export const MODEL_MEAN = [0.485, 0.456, 0.406] as const;
/**
 * Desviaciones RGB correspondientes a MODEL_MEAN para normalizar el tensor.
 * Deben conservar el mismo orden de canales que las medias.
 */
export const MODEL_STD = [0.229, 0.224, 0.225] as const;

/**
 * Normaliza una probabilidad BCC, aplica el umbral y construye el resultado de interfaz.
 * Rechaza NaN e infinitos, recorta valores finitos fuera de [0,1] y clasifica
 * como BCC al alcanzar exactamente el umbral. La confianza en este contrato es
 * la probabilidad BCC, no necesariamente la probabilidad de la clase elegida.
 */
export function decodePrediction(
  probabilitiesBcc: number,
  threshold: number = MODEL_THRESHOLD,
): DecodedPrediction {
  if (!Number.isFinite(probabilitiesBcc)) {
    throw new Error('La probabilidad BCC no es finita.');
  }
  const bcc = Math.max(0, Math.min(1, probabilitiesBcc));
  const verdict: ModelVerdict = bcc >= threshold ? 'BCC' : 'NO_BCC';
  return {
    probabilities: {BCC: bcc, NO_BCC: 1 - bcc},
    verdict,
    confidence: bcc,
  };
}


/**
 * Decodifica una salida sigmoid escalar y delega normalización/clasificación.
 * Exige exactamente un valor; salidas con logits de dos clases deben procesarse
 * en el adaptador correspondiente y no pueden pasar por esta función.
 */
export function decodeOutput(raw: number[]): DecodedPrediction {
  if (raw.length !== 1) {
    throw new Error(`Se esperaba salida sigmoid de 1 unidad; recibido ${raw.length}`);
  }
  return decodePrediction(raw[0]);
}

/**
 * Implementación de sustitución para plataformas sin motor de inferencia.
 * Las operaciones de carga e inferencia rechazan de forma explícita y release
 * no hace nada, permitiendo que el ciclo de vida común no necesite bifurcarse.
 */
export class UnavailableModelRunner implements ModelRunner {
  /**
   * Rechaza carga cuando no existe un motor nativo compatible.
   * El path solo satisface la interfaz compartida y no se lee ni guarda.
   */
  async load(_modelPath: string): Promise<void> {
    throw new Error('El motor de inferencia no está disponible.');
  }

  /**
   * Rechaza inferencia porque este adaptador representa capacidad no disponible.
   * Los bytes no se inspeccionan ni se registran.
   */
  async predict(_image: Uint8Array): Promise<DecodedPrediction> {
    throw new Error('El motor de inferencia no está disponible.');
  }

  /**
   * Implementa liberación vacía para mantener compatibilidad con el ciclo de vida común.
   * No hay sesión ni recurso nativo que cerrar.
   */
  async release(): Promise<void> {}
}

