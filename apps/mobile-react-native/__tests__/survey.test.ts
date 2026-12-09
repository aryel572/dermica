import {buildSurveyPayload, getPendingSurvey, submitSurvey, validateSurvey, SurveyScores} from '../src/data/survey';
import {storage, STORAGE_KEYS} from '../src/data/storage';
import {CONSENT_VERSION} from '../src/consent/constancia';

/**
 * Vector fijo de diez respuestas usado para validar payloads y persistencia.
 * Mantiene valores enteros dentro del rango SUS admitido.
 */
const scores = [5, 4, 3, 2, 1, 5, 4, 3, 2, 1] as SurveyScores;

/**
 * Comprueba validación de identidad y del vector SUS de diez respuestas.
 * Incluye combinaciones conflictivas de nombre/anonimato, nombre vacío anónimo,
 * longitud incompleta y valor fuera de escala; no realiza llamadas de red.
 */
test('requires exactly one identity choice and ten integer answers in range', () => {
  expect(validateSurvey('', false, scores)).toContain('nombre');
  expect(validateSurvey('Ana', true, scores)).toContain('anónimo');
  expect(validateSurvey('  ', true, scores)).toBeNull();
  expect(validateSurvey('Ana', false, [...scores.slice(0, 9)])).toContain('10 afirmaciones');
  expect(validateSurvey('Ana', false, [0, ...scores.slice(1)])).toContain('10 afirmaciones');
});

/**
 * Verifica payload normalizado y transición a completado únicamente en HTTP 201.
 * Sustituye fetch por doble controlado, inspecciona ruta/método/cuerpo y confirma
 * limpieza de cola local tras éxito; restaura la función original al finalizar.
 */
test('builds the required payload and marks completion only after HTTP 201', async () => {
  const payload = buildSurveyPayload(' Ana ', false, scores, 'image');
  expect(payload).toEqual({
    name: 'Ana', anonymous: false, scores, triggerType: 'image',
    appVersion: '0.0.1', consentVersion: CONSENT_VERSION,
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({status: 201} as Response));
  await storage.removeItem(STORAGE_KEYS.surveyCompleted);
  await submitSurvey(payload);
  const [url, options] = (globalThis.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('https://dermica-models.dermica.workers.dev/survey');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual(payload);
  expect(await storage.getItem(STORAGE_KEYS.surveyCompleted)).toBe('true');
  expect(await storage.getItem(STORAGE_KEYS.surveyPending)).toBeNull();
  globalThis.fetch = originalFetch;
});

/**
 * Comprueba que una respuesta HTTP fallida conserva exactamente el payload para reintento.
 * Usa una encuesta anónima y estado local inicialmente incompleto; confirma
 * que el envío rechaza y no marca la tarea como completada.
 */
test('failed POST stores the exact pending payload and leaves completion unset', async () => {
  const payload = buildSurveyPayload('', true, scores, 'subset');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({status: 503} as Response));
  await storage.removeItem(STORAGE_KEYS.surveyCompleted);
  await expect(submitSurvey(payload)).rejects.toThrow('HTTP 503');
  expect(await getPendingSurvey()).toEqual(payload);
  expect(await storage.getItem(STORAGE_KEYS.surveyCompleted)).toBeNull();
  globalThis.fetch = originalFetch;
});

