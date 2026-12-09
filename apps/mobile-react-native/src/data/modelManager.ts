
import RNFS from 'react-native-fs';
import {SERVER_BASE_URL, SERVER_ROUTES} from '../config/server';
import {storage, STORAGE_KEYS} from './storage';
import {sha256File, Sha256UnavailableError} from './sha256File';

/**
 * Metadatos mínimos que el cliente móvil consume del endpoint de versión.
 * El hash puede publicarse bajo cualquiera de dos claves y el tamaño no siempre
 * está disponible para comparación tras la descarga.
 */
export type ModelInfo = {
  version: string;
  primary: {path: string; size_bytes: number | null; download_url: string};
  float16_sha256?: string | null;
  sha256?: string | null;
};
/**
 * Progreso acumulado de descarga; totalBytes nulo indica que el servidor no lo informó.
 */
export type DownloadProgress = {bytesRead: number; totalBytes: number | null};
/**
 * Ruta local y datos de integridad asociados con la instalación vigente.
 * sha256 contiene el hash calculado localmente, no necesariamente uno publicado.
 */
export type InstalledModel = {path: string; version: string; sha256: string};
const modelPathKey = STORAGE_KEYS.modelPath;
/**
 * Genera nombre de instalación que incluye versión saneada, prefijo de hash y marca temporal.
 * La sustitución de caracteres limita la versión a un nombre seguro; el sufijo
 * temporal evita colisiones de instalaciones repetidas.
 */
const finalPath = (version: string, digest: string) =>
  `${RNFS.DocumentDirectoryPath}/model-${version.replace(/[^a-zA-Z0-9._-]/g, '_')}-${digest.slice(0, 12)}-${Date.now()}.bin`;

/**
 * Realiza GET JSON con límite de tiempo y exige respuesta HTTP exitosa.
 * Aborta después de 15 segundos, limpia siempre el temporizador y decodifica la
 * respuesta como el tipo solicitado sin validación estructural adicional.
 */
async function json<T>(route: string): Promise<T> {
  
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${SERVER_BASE_URL}${route}`, {signal: controller.signal});
    if (!response.ok) throw new Error(`El servidor respondió con un error (código ${response.status}).`);
    return await response.json() as T;
  } finally { clearTimeout(timeout); }
}

/**
 * Verifica ruta instalada, existencia e integridad SHA-256 antes de devolver metadatos.
 * Si faltan claves o archivo devuelve null; si el hash difiere elimina el modelo
 * y su metadata. La falta del módulo nativo se propaga, mientras otros errores
 * de cálculo limpian metadata y devuelven null.
 */
export async function installedModel(): Promise<InstalledModel | null> {
  
  const path = await storage.getItem(modelPathKey);
  const version = await storage.getItem(STORAGE_KEYS.modelVersion);
  const expected = await storage.getItem(STORAGE_KEYS.modelSha256);
  if (!path || !version || !expected || !(await RNFS.exists(path))) return null;
  try {
    const actual = await sha256File(path);
    if (actual.toLowerCase() !== expected.toLowerCase()) {
      await RNFS.unlink(path);
      await clearModelMetadata();
      return null;
    }
    return {path, version, sha256: actual};
  } catch (error) {
    if (error instanceof Sha256UnavailableError) throw error;
    await clearModelMetadata();
    return null;
  }
}

/**
 * Descarga la versión publicada, comprueba tamaño/hash y la instala preservando
 * la versión previa hasta tener metadata nueva. Informa progreso, reintenta
 * fallos recuperables hasta tres veces, limpia temporales y persiste ruta,
 * versión y hash solo tras mover el archivo al destino final. Los hashes ausentes
 * no impiden instalación; discrepancias de tamaño/hash son fallos no reintentables.
 */
export async function downloadAndInstall(
  onProgress: (progress: DownloadProgress) => void,
): Promise<InstalledModel> {
  
  const info = await json<ModelInfo>(SERVER_ROUTES.latestVersion);
  if (!info?.version || !info.primary?.path) throw new Error('El servidor no publicó una IA válida.');
  const url = `${SERVER_BASE_URL}${SERVER_ROUTES.download(info.primary.path)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const temp = `${RNFS.DocumentDirectoryPath}/.model-${Date.now()}-${attempt}.download`;
    let retryable = true;
    try {
    onProgress({bytesRead: 0, totalBytes: null});
    const result = await RNFS.downloadFile({
      fromUrl: url, toFile: temp, progressInterval: 250,
      progress: p => onProgress({bytesRead: p.bytesWritten, totalBytes: p.contentLength > 0 ? p.contentLength : null}),
    }).promise;
    if (result.statusCode < 200 || result.statusCode >= 300) {
      const e = new Error(`Descarga fallida (HTTP ${result.statusCode}).`);
      if (result.statusCode < 500) { retryable = false; throw e; }
      throw Object.assign(e, {retryable: true});
    }
    const stat = await RNFS.stat(temp);
    if (info.primary.size_bytes != null && stat.size !== info.primary.size_bytes) { retryable = false; throw new Error('La descarga no superó la verificación de tamaño; no se instaló nada.'); }
    const actual = await sha256File(temp);
    const published = info.float16_sha256 || info.sha256;
    if (published && actual.toLowerCase() !== published.toLowerCase()) { retryable = false; throw new Error('La descarga no superó la verificación SHA-256; no se instaló nada.'); }
    const destination = finalPath(info.version, actual);
    await RNFS.moveFile(temp, destination);
    retryable = false;
    
    const oldPath = await storage.getItem(STORAGE_KEYS.modelPath);
    await storage.setMany({
      [STORAGE_KEYS.modelPath]: destination,
      [STORAGE_KEYS.modelVersion]: info.version,
      [STORAGE_KEYS.modelSha256]: actual,
      [STORAGE_KEYS.modelDeleted]: 'false',
    });
    if (oldPath && oldPath !== destination && await RNFS.exists(oldPath)) {
      await RNFS.unlink(oldPath).catch(() => undefined);
    }
    return {path: destination, version: info.version, sha256: actual};
    } catch (error) {
      if (await RNFS.exists(temp)) await RNFS.unlink(temp).catch(() => undefined);
      if (!retryable || attempt === 2 || (error as {retryable?: boolean})?.retryable === false) throw error;
    }
  }
  throw new Error('No se pudo descargar la IA.');
}

/**
 * Elimina el archivo registrado, retira metadata y marca el borrado solicitado.
 * Si el archivo ya no existe continúa con la limpieza; errores de borrado o
 * almacenamiento se propagan y pueden dejar el estado parcialmente actualizado.
 */
export async function deleteInstalledModel(): Promise<void> {
  
  const path = await storage.getItem(modelPathKey);
  if (path && await RNFS.exists(path)) await RNFS.unlink(path);
  await clearModelMetadata();
  await storage.setItem(STORAGE_KEYS.modelDeleted, 'true');
}

/**
 * Elimina las claves que describen la instalación, sin cambiar el marcador de borrado.
 * Las operaciones son secuenciales; un fallo puede dejar metadata parcialmente
 * retirada y se propaga al llamador.
 */
async function clearModelMetadata(): Promise<void> {
  
  await storage.removeItem(STORAGE_KEYS.modelPath);
  await storage.removeItem(STORAGE_KEYS.modelVersion);
  await storage.removeItem(STORAGE_KEYS.modelSha256);
}

/**
 * Fachada de consultas del servicio para estado, última versión y metadatos.
 * Cada método devuelve la promesa tipada del helper JSON; no modifica archivos
 * ni valida detalladamente los objetos recibidos.
 */
export const modelReleaseApi = {
  /**
   * Consulta salud del servicio para comprobar conectividad y disponibilidad.
   * Devuelve el JSON del endpoint y propaga errores HTTP, de red o decodificación.
   */
  health: () => json<{status: string}>(SERVER_ROUTES.health),
  /**
   * Obtiene metadatos de la versión móvil más reciente.
   * El tipo describe la respuesta esperada, pero el JSON no se valida en ejecución.
   */
  latest: () => json<ModelInfo>(SERVER_ROUTES.latestVersion),
  /**
   * Lista metadatos de recursos expuestos por el catálogo.
   * La respuesta se conserva como unknown para no afirmar una forma no declarada aquí.
   */
  models: () => json<unknown[]>(SERVER_ROUTES.models),
  /**
   * Recupera metadatos de un recurso cuya ruta se codifica por componentes.
   * Los errores de consulta se propagan sin traducirse a una forma de dominio.
   */
  model: (path: string) => json<unknown>(SERVER_ROUTES.model(path)),
};
