import {storage, STORAGE_KEYS} from './storage';

/**
 * Evento individual de inferencia conservado en almacenamiento local.
 * INVALID permite registrar una imagen que no produjo resultado; confidence y
 * rawProbability permanecen obligatorios para mantener el formato validable.
 */
export type HistoryImage = {
  kind: 'image'; id: number; createdAt: number; imageName: string | null;
  verdict: 'BCC' | 'NO_BCC' | 'INVALID'; confidence: number; rawProbability: number;
  error?: string; imageUri?: string;
};
/**
 * Imagen integrante de un evento de validación de subconjunto.
 * Las etiquetas nulas representan datos ausentes o selecciones todavía pendientes.
 */
export type HistorySubsetImage = {
  name: string; uri: string; modelDiagnosis: 'BCC' | 'NO_BCC' | null;
  officialDiagnosis: 'BCC' | 'NO_BCC' | null; doctorDiagnosis: 'BCC' | 'NO_BCC' | null;
  rawProbability?: number | null;
};
/**
 * Evento agregado de validación, compatible con registros pendientes e históricos.
 * `images` y campos de estado pueden faltar en entradas antiguas; las métricas
 * agregadas se mantienen para presentar resultados sin reconstruir el conjunto.
 */
export type HistorySubset = {
  kind: 'subset'; id: number; createdAt: number; folderLabel: string; subsetId?: string;
  imageCount: number; excludedCount: number; ta: number; nfs: number;
  peo: number; tp: number; tn: number; fp: number; fn: number;
  validationStatus?: 'PENDING' | 'VALIDATED'; images?: HistorySubsetImage[]; modelFailures?: number;
};
/**
 * Unión discriminada por `kind` para todas las entradas persistidas del historial.
 * Las variantes de imagen y subset se validan de forma distinta al leer JSON.
 */
export type HistoryEvent = HistoryImage | HistorySubset;

/**
 * Lee, valida y ordena cronológicamente descendente el historial persistido.
 * Una clave ausente, JSON corrupto o estructura no-array produce lista vacía;
 * los eventos individuales inválidos se filtran. Los errores del adaptador de
 * almacenamiento se propagan, distinguiéndose de un contenido malformado.
 */
export async function getHistory(): Promise<HistoryEvent[]> {
  const value = await storage.getItem(STORAGE_KEYS.history);
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEvent).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

/**
 * Elimina una sola entrada por identificador y persiste el resto del historial.
 * Si no hay coincidencia vuelve a escribir la lista equivalente; no falla por
 * un ID inexistente, aunque sí propaga errores de almacenamiento.
 */
export async function deleteHistoryEntry(id: number): Promise<void> {
  const next = (await getHistory()).filter(event => event.id !== id);
  await storage.setItem(STORAGE_KEYS.history, JSON.stringify(next));
}

/**
 * Sustituye el historial local por una lista vacía.
 * La operación afecta solo almacenamiento del dispositivo y propaga fallos de
 * escritura para que el llamador pueda informar que no se completó.
 */
export async function clearHistory(): Promise<void> {
  await storage.setItem(STORAGE_KEYS.history, '[]');
}

/**
 * Añade un evento local con identificador temporal monotónico respecto a los existentes.
 * Lee el historial filtrado, crea fecha actual y persiste el nuevo elemento al
 * inicio. Si dos escrituras concurrentes ocurren, la lectura-modificación-
 * escritura no constituye una transacción y puede perder actualizaciones.
 */
export async function addHistory(event: Omit<HistoryImage, 'id' | 'createdAt'> | Omit<HistorySubset, 'id' | 'createdAt'>): Promise<HistoryEvent> {
  const previous = await getHistory();
  const item = {...event, id: Math.max(Date.now(), ...previous.map(old => old.id + 1)), createdAt: Date.now()} as HistoryEvent;
  await storage.setItem(STORAGE_KEYS.history, JSON.stringify([item, ...previous]));
  return item;
}

/**
 * Actualiza un evento subset mediante una función de transformación pura.
 * Devuelve null si el ID no existe o corresponde a una imagen individual;
 * de lo contrario reemplaza el evento y lo persiste. No cambia su posición
 * temporal ni garantiza atomicidad ante escrituras simultáneas.
 */
export async function updateHistorySubset(id: number, mutate: (event: HistorySubset) => HistorySubset): Promise<HistorySubset | null> {
  const previous = await getHistory();
  const current = previous.find(event => event.kind === 'subset' && event.id === id);
  if (!current || current.kind !== 'subset') return null;
  const updated = mutate(current);
  const next = previous.map(event => event.id === id ? updated : event);
  await storage.setItem(STORAGE_KEYS.history, JSON.stringify(next));
  return updated;
}

/**
 * Comprueba de forma defensiva que un valor JSON corresponda a un evento admitido.
 * Valida IDs/fechas, variantes imagen/subconjunto, rangos de probabilidades y
 * diagnósticos; los campos opcionales conservan compatibilidad con registros
 * que no contienen imágenes o estado nuevo. Rechaza estructuras parciales en
 * lugar de intentar repararlas.
 */
function isEvent(value: unknown): value is HistoryEvent {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  if (!Number.isSafeInteger(e.id) || !Number.isFinite(e.createdAt)) return false;
  if (e.kind === 'image') {
    return (e.imageName === null || typeof e.imageName === 'string') &&
      (e.verdict === 'BCC' || e.verdict === 'NO_BCC' || e.verdict === 'INVALID') &&
      typeof e.confidence === 'number' && Number.isFinite(e.confidence) && e.confidence >= 0 && e.confidence <= 1 &&
      typeof e.rawProbability === 'number' && Number.isFinite(e.rawProbability) && e.rawProbability >= 0 && e.rawProbability <= 1 &&
      (e.error === undefined || typeof e.error === 'string') &&
      (e.imageUri === undefined || e.imageUri === null || typeof e.imageUri === 'string');
  }
  if (!(e.kind === 'subset' && typeof e.folderLabel === 'string' &&
    ['imageCount', 'excludedCount', 'nfs', 'tp', 'tn', 'fp', 'fn'].every(k => Number.isSafeInteger(e[k])) &&
    ['ta', 'peo'].every(k => typeof e[k] === 'number' && Number.isFinite(e[k])))) return false;
  if (e.validationStatus !== undefined && e.validationStatus !== 'PENDING' && e.validationStatus !== 'VALIDATED') return false;
  if (e.modelFailures !== undefined && (!Number.isSafeInteger(e.modelFailures) || (e.modelFailures as number) < 0)) return false;
  if (e.images !== undefined && (!Array.isArray(e.images) || !e.images.every(image => {
    if (!image || typeof image !== 'object') return false;
    const item = image as Record<string, unknown>;
    const diagnosis = (value: unknown) => value === null || value === 'BCC' || value === 'NO_BCC';
    return typeof item.name === 'string' && typeof item.uri === 'string' &&
      diagnosis(item.modelDiagnosis) && diagnosis(item.officialDiagnosis) && diagnosis(item.doctorDiagnosis) &&
      (item.rawProbability === undefined || item.rawProbability === null || (typeof item.rawProbability === 'number' && Number.isFinite(item.rawProbability) && item.rawProbability >= 0 && item.rawProbability <= 1));
  }))) return false;
  return true;
}

