import {createAsyncStorage} from '@react-native-async-storage/async-storage';

/**
 * Instancia el almacenamiento asíncrono bajo el espacio de nombres de Dermica.
 * Todas las operaciones persistentes del cliente se aíslan mediante esta
 * instancia; los errores de lectura/escritura dependen del adaptador nativo.
 */
export const storage = createAsyncStorage('dermica');
/**
 * Centraliza claves de persistencia para historial, modelo, consentimiento y encuesta.
 * Las claves son constantes para evitar discrepancias entre módulos y la
 * propiedad `as const` conserva sus literales en el sistema de tipos.
 */
export const STORAGE_KEYS = {
  history: 'history_events',
  modelPath: 'model_path',
  modelVersion: 'model_version',
  modelSha256: 'model_sha256',
  modelDeleted: 'model_deleted_by_user',
  consentAccepted: 'consent_accepted',
  consentVersion: 'consent_version',
  surveyCompleted: 'survey_completed',
  surveyPending: 'survey_pending',
} as const;

