import {matchGroundTruth, planSubsets, ListedEntry} from '../src/core/subsetPlanner';

/**
 * Crea un registro de archivo plano para las entradas del selector simulado.
 * El URI facilita distinguir recursos sin acceder al sistema de archivos.
 */
const file = (name: string): ListedEntry => ({name, isDirectory: false, uri: `content://${name}`});
/**
 * Crea una carpeta con descendientes explícitos para probar planificación por nivel.
 * Los hijos no se leen desde disco y conservan el orden que recibe el planificador.
 */
const folder = (name: string, children: ListedEntry[]): ListedEntry => ({name, isDirectory: true, uri: `content://${name}`, children});
/**
 * Crea entrada de ground_truth ya resumida como válida por la capa lectora.
 * El planificador consume este estado sin analizar contenido JSON.
 */
const gt = (labels: Record<string, boolean>): ListedEntry => ({...file('ground_truth.json'), groundTruthValid: true, groundTruthLabels: labels});

/**
 * Agrupa los casos que fijan las reglas de elegibilidad, orden y emparejamiento.
 * Cada prueba trabaja con fixtures locales y no solicita permisos de archivos.
 */
describe('planSubsets', () => {
  /**
   * Da prioridad a un ground_truth de raíz y ordena formatos soportados.
   * Incluye GIF no elegible y carpeta anidada para probar que no se mezclan
   * candidatos descendientes en el plan raíz.
   */
  test('root with valid GT wins and creates one subset with sorted supported images', () => {
    const result = planSubsets('root', [file('z.PNG'), gt({'z.PNG': true}), file('A.jpeg'), file('ignore.gif'), folder('nested', [gt({'x.jpg': true}), file('x.jpg')])]);
    expect(result.plans).toHaveLength(1);
    expect(result.plans[0].folderLabel).toBe('root');
    expect(result.plans[0].images.map(image => image.name)).toEqual(['A.jpeg', 'z.PNG']);
  });

  /**
   * Comprueba que se planifican las carpetas hijas elegibles en orden estable.
   * Los nombres con distinta capitalización validan la comparación normalizada.
   */
  test('plans all eligible immediate child subsets in stable order', () => {
    const result = planSubsets('parent', [
      folder('zeta', [gt({'z.jpg': true}), file('z.jpg')]),
      folder('Alpha', [file('a.png'), gt({'a.png': false})]),
    ]);
    expect(result.plans.map(plan => plan.folderLabel)).toEqual(['Alpha', 'zeta']);
  });

  /**
   * Verifica las causas de omisión para falta de etiqueta, etiqueta inválida e imágenes ausentes.
   * No debe producir planes y debe informar error global cuando ninguna carpeta
   * cumple los requisitos.
   */
  test('requires a valid GT and supported images; skips no-GT, invalid-GT, and image-empty folders', () => {
    const result = planSubsets('parent', [
      folder('missing-gt', [file('x.jpg')]),
      folder('missing-images', [gt({'missing.jpg': true})]),
      folder('invalid-gt', [{...file('ground_truth.json'), groundTruthValid: false}, file('bad.png')]),
    ]);
    expect(result.plans).toEqual([]);
    expect(result.skipped).toHaveLength(3);
    expect(result.error).toContain('No se encontraron');
  });
});

/**
 * Empareja por nombre base exacto y cuenta imágenes sin etiqueta oficial.
 * Una etiqueta falsa sigue siendo válida, aunque este caso prueba una etiqueta
 * positiva y otra cuyo nombre no aparece en el mapa.
 */
test('maps official labels by exact basename and excludes images with no official label', () => {
  const matched = matchGroundTruth([file('a.jpg'), file('b.jpg')], new Map([['a.jpg', true], ['orphan.jpg', false]]));
  expect(matched.matched.map(item => [item.image.name, item.truth])).toEqual([['a.jpg', true]]);
  expect(matched.excluded).toBe(1);
});

