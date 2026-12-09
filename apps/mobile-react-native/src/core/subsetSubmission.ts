
import {Diagnosis, ValidationImage} from './doctorValidation';

/**
 * Estados remotos que el catálogo expone para un subconjunto.
 * VALIDATED significa que el servidor ya recibió una validación persistente.
 */
export type CatalogStatus = 'AVAILABLE' | 'VALIDATED';
/**
 * Elige el rótulo de catálogo priorizando el estado remoto de validación.
 * Si no está validado, la presencia local en historial prevalece sobre
 * disponibilidad; las entradas no registradas se presentan como disponibles.
 */
export function subsetCatalogLabel(status: CatalogStatus, inHistory: boolean): 'Disponible' | 'En tu historial' | 'Validado' {
  return status === 'VALIDATED' ? 'Validado' : inHistory ? 'En tu historial' : 'Disponible';
}

/**
 * Convierte diagnósticos completos del profesional en el mapa de envío por nombre.
 * Rechaza conjuntos vacíos o con alguna etiqueta pendiente; el nombre de cada
 * imagen se conserva como clave exacta para la comprobación estricta del Worker.
 */
export function normalizeSelections(images: ValidationImage[]): Record<string, Diagnosis> {
  if (!images.length || images.some(image => image.doctorDiagnosis === null)) {
    throw new Error('Selecciona un diagnóstico para todas las imágenes.');
  }
  return Object.fromEntries(images.map(image => [image.name, image.doctorDiagnosis!]));
}
