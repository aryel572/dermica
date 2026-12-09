import {WORKER_BASE_URL, SERVER_ROUTES} from '../config/server';
import {CONSENT_VERSION} from '../consent/constancia';
import {storage, STORAGE_KEYS} from './storage';

/**
 * Flujos de aplicación que pueden iniciar una encuesta SUS.
 * El valor se adjunta al payload para identificar su origen.
 */
export type SurveyTrigger = 'image' | 'subset';
/**
 * Tupla de exactamente diez respuestas enteras de la escala SUS.
 * La validación de rango [1,5] se realiza en validateSurvey.
 */
export type SurveyScores = [number, number, number, number, number, number, number, number, number, number];
/**
 * Forma enviada al endpoint de encuesta.
 * El nombre nulo representa anonimato; las versiones identifican el contrato
 * de aplicación y consentimiento asociado con las respuestas.
 */
export type SurveyPayload = {
  name: string | null;
  anonymous: boolean;
  scores: SurveyScores;
  triggerType: SurveyTrigger;
  appVersion: string;
  consentVersion: string;
};

/**
 * Valida nombre/anonimato y que haya diez respuestas enteras de 1 a 5.
 * Devuelve el primer mensaje de error en español o null si el formulario es
 * válido. El anonimato requiere nombre vacío; el registro identificado requiere
 * texto no vacío tras recortar espacios.
 */
export function validateSurvey(name: string, anonymous: boolean, scores: number[]): string | null {
  if (anonymous ? name.trim().length > 0 : name.trim().length === 0) {
    return anonymous ? 'El registro anónimo no debe incluir un nombre.' : 'Escribe tu nombre o selecciona el registro anónimo.';
  }
  if (scores.length !== 10 || scores.some(score => !Number.isInteger(score) || score < 1 || score > 5)) {
    return 'Selecciona una respuesta del 1 al 5 en las 10 afirmaciones.';
  }
  return null;
}

/**
 * Valida datos y construye el payload de encuesta con versiones de app/consentimiento.
 * Recorta el nombre en modo identificado y lo sustituye por null en modo
 * anónimo; lanza Error con el primer problema de validación y no modifica
 * puntuaciones ni tipo de activación.
 */
export function buildSurveyPayload(
  name: string,
  anonymous: boolean,
  scores: SurveyScores,
  triggerType: SurveyTrigger,
): SurveyPayload {
  const error = validateSurvey(name, anonymous, scores);
  if (error) throw new Error(error);
  return {
    name: anonymous ? null : name.trim(),
    anonymous,
    scores,
    triggerType,
    appVersion: '0.0.1',
    consentVersion: CONSENT_VERSION,
  };
}

/**
 * Recupera una respuesta pendiente solo si el JSON cumple el contrato actual.
 * Devuelve null si no hay dato, el contenido está corrupto o alguno de sus
 * campos no pasa validación; no borra el registro inválido para no descartar
 * automáticamente datos que podrían requerir inspección.
 */
export async function getPendingSurvey(): Promise<SurveyPayload | null> {
  const value = await storage.getItem(STORAGE_KEYS.surveyPending);
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as SurveyPayload;
    return parsed && (parsed.triggerType === 'image' || parsed.triggerType === 'subset') &&
      typeof parsed.anonymous === 'boolean' && (parsed.name === null || typeof parsed.name === 'string') &&
      Array.isArray(parsed.scores) && !validateSurvey(parsed.name || '', parsed.anonymous, parsed.scores) &&
      typeof parsed.appVersion === 'string' && typeof parsed.consentVersion === 'string'
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export class SurveySubmissionError extends Error {
  /**
   * Crea un error tipado para fallos de envío que dejan la encuesta en cola local.
   * El nombre diferenciado permite a la interfaz reconocer el caso sin cambiar
   * el mensaje visible; el constructor conserva la semántica normal de Error.
   */
  constructor(message: string) {
    super(message);
    this.name = 'SurveySubmissionError';
  }
}

/**
 * Envía una respuesta y conserva el payload local para reintento si el servidor falla.
 * Solo considera éxito HTTP 201; ante error de red o cualquier otro estado,
 * escribe primero la respuesta pendiente y lanza SurveySubmissionError. En éxito
 * marca la encuesta como completada y elimina la cola best-effort. No implementa
 * reintentos automáticos ni calcula la puntuación SUS.
 */
export async function submitSurvey(payload: SurveyPayload): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${WORKER_BASE_URL}${SERVER_ROUTES.survey}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
  } catch {
    await storage.setItem(STORAGE_KEYS.surveyPending, JSON.stringify(payload));
    throw new SurveySubmissionError('Sin conexión con el servidor. La respuesta quedó guardada; reintenta el envío.');
  }
  if (response.status !== 201) {
    await storage.setItem(STORAGE_KEYS.surveyPending, JSON.stringify(payload));
    throw new SurveySubmissionError(`El servidor respondió con HTTP ${response.status}. La respuesta quedó guardada; reintenta el envío.`);
  }
  await storage.setItem(STORAGE_KEYS.surveyCompleted, 'true');
  await storage.removeItem(STORAGE_KEYS.surveyPending).catch(() => undefined);
}

