/**
 * URL base del servicio usado por las operaciones de catálogo, descarga y encuesta.
 * El cliente móvil debe apuntar a un Worker compatible; la constante contiene
 * una URL pública configurada y no credenciales.
 */
export const SERVER_BASE_URL = 'https://dermica-models.dermica.workers.dev';
/**
 * Alias semántico para llamadas de envío que usan el Worker.
 * Mantiene una única URL base compartida por las consultas y los POST.
 */
export const WORKER_BASE_URL = SERVER_BASE_URL;

/**
 * Rutas canónicas de la API móvil y constructores de rutas codificados por segmento.
 * Los métodos model/download preservan las barras como separadores y codifican
 * cada componente por separado; las rutas estáticas reflejan endpoints usados
 * por el cliente, sin validar que el servidor remoto esté disponible.
 */
export const SERVER_ROUTES = {
  health: '/health',
  
  models: '/models',
  versions: '/versions',
  latestVersion: '/mobile/models/latest',
  downloadLatest: '/mobile/models/latest/download',
  survey: '/survey',
  model: (path: string) =>
    `/models/${path.split('/').map(encodeURIComponent).join('/')}`,
  download: (path: string) =>
    `/download/${path.split('/').map(encodeURIComponent).join('/')}`,
} as const;

