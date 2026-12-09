import {calculateDoctorValidation, canValidateDoctorSubset, probableDiagnosisText, ValidationGroup} from '../src/core/doctorValidation';

/**
 * Grupo mixto para comprobar que la verdad oficial y el juicio profesional dominan el cómputo.
 * Incluye una predicción discordante y referencias ausentes para aislar exclusiones.
 */
const group: ValidationGroup = {
  folderLabel: 'Lote',
  images: [
    {id: '1', name: '1.jpg', uri: 'file:///1.jpg', officialDiagnosis: 'BCC', modelDiagnosis: 'NO_BCC', doctorDiagnosis: 'BCC'},
    {id: '2', name: '2.jpg', uri: 'file:///2.jpg', officialDiagnosis: 'NO_BCC', modelDiagnosis: 'BCC', doctorDiagnosis: 'NO_BCC'},
    {id: '3', name: '3.jpg', uri: 'file:///3.jpg', officialDiagnosis: 'NO_BCC', modelDiagnosis: 'NO_BCC', doctorDiagnosis: 'BCC'},
    {id: '4', name: '4.jpg', uri: 'file:///4.jpg', officialDiagnosis: 'BCC', modelDiagnosis: null, doctorDiagnosis: 'NO_BCC'},
    {id: '5', name: '5.jpg', uri: 'file:///5.jpg', officialDiagnosis: null, modelDiagnosis: 'BCC', doctorDiagnosis: 'NO_BCC'},
  ],
};

/**
 * Confirma que la matriz compara etiqueta profesional con referencia oficial.
 * Incluye un fallo del modelo y una referencia ausente para comprobar que la
 * primera no cambia métricas y la segunda se excluye del denominador.
 */
test('scores official truth against doctor selection, ignores model reference, and excludes missing metadata', () => {
  const result = calculateDoctorValidation(group);
  expect(result.totals).toEqual({tp: 1, tn: 1, fp: 1, fn: 1});
  expect(result.metrics).toMatchObject({ta: 50, nfs: 1, peo: 50});
  expect(result.excluded).toBe(1);
  expect(result.modelFailures).toBe(1);
});

/**
 * Comprueba que ninguna imagen puede quedar sin juicio profesional, aunque carezca de referencia.
 * Verifica tanto el predicado previo como el error explícito del cálculo.
 */
test('requires doctor choices for every image, independent of official metadata', () => {
  const invalid = {...group, images: group.images.map(image => image.id === '2' ? {...image, doctorDiagnosis: null} : image)};
  expect(canValidateDoctorSubset(invalid.images)).toBe(false);
  expect(() => calculateDoctorValidation(invalid)).toThrow('todas las imágenes');
  const absentMetadataOnly = {...group, images: [{...group.images[4], officialDiagnosis: null, doctorDiagnosis: null}]};
  expect(canValidateDoctorSubset(absentMetadataOnly.images)).toBe(false);
});

/**
 * Verifica complemento de probabilidad para clase No-BCC y rechazo de valores nulos.
 * Los textos se comparan literalmente para proteger el formato que presenta la UI.
 */
test('formats the probability of the displayed diagnosis and rejects invalid probability', () => {
  expect(probableDiagnosisText('BCC', 0.83)).toBe('Es probable que sea BCC en un 83.0 %');
  expect(probableDiagnosisText('NO_BCC', 0.83)).toBe('Es probable que sea No-BCC en un 17.0 %');
  expect(probableDiagnosisText('BCC', null)).toBe('Sin salida de la IA');
});

