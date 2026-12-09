import {normalizeSelections, subsetCatalogLabel} from '../src/core/subsetSubmission';
import {ValidationImage} from '../src/core/doctorValidation';

/**
 * Crea un fixture mínimo para validar formato de selección remota.
 * Las etiquetas de modelo y referencia quedan ausentes para aislar el requisito
 * que se prueba: diagnóstico profesional y nombre de archivo.
 */
const img = (name: string, doctorDiagnosis: ValidationImage['doctorDiagnosis']): ValidationImage => ({
  id: name, name, uri: '', modelDiagnosis: null, officialDiagnosis: null, doctorDiagnosis,
});

/**
 * Agrupa reglas locales para etiquetas y formato de selección de validación remota.
 * No ejecuta peticiones HTTP; el comportamiento de red se cubre en pruebas del Worker.
 */
describe('remote subset validation', () => {
  /**
   * Comprueba precedencia del estado remoto VALIDATED sobre historial local.
   * Recorre además las dos presentaciones restantes para subconjuntos disponibles.
   */
  it('derives catalog label with server validation taking precedence', () => {
    expect(subsetCatalogLabel('AVAILABLE', false)).toBe('Disponible');
    expect(subsetCatalogLabel('AVAILABLE', true)).toBe('En tu historial');
    expect(subsetCatalogLabel('VALIDATED', true)).toBe('Validado');
  });
  /**
   * Exige etiqueta para toda imagen y produce mapa por nombres originales.
   * La prueba cubre rechazo de selección pendiente y serialización de ambas clases.
   */
  it('requires each selection and normalizes image names for POST', () => {
    expect(() => normalizeSelections([img('a.jpg', null)])).toThrow();
    expect(normalizeSelections([img('a.jpg', 'BCC'), img('b.jpg', 'NO_BCC')])).toEqual({
      'a.jpg': 'BCC', 'b.jpg': 'NO_BCC',
    });
  });
});

