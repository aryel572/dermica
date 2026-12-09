
/**
 * Archivo o directorio enumerado por el selector de documentos.
 * `children` permite planificar un nivel de subdirectorios y los campos de
 * ground truth representan datos ya leídos por la capa que accede al sistema.
 */
export type ListedEntry = {
  name: string;
  uri?: string;
  isDirectory: boolean;
  children?: ListedEntry[];
  groundTruthValid?: boolean;
  groundTruthLabels?: Record<string, boolean>;
};
/**
 * Subconjunto elegible con referencia oficial e imágenes ordenadas.
 * directoryUri identifica la carpeta padre cuando el plan procede de un lote.
 */
export type PlannedSubset = {
  folderLabel: string;
  directoryUri?: string;
  groundTruth: ListedEntry;
  images: ListedEntry[];
};
/**
 * Resultado de planificar selección única, lote o caso no elegible.
 * `skipped` conserva razones por carpeta en lote; `error` resume ausencia total
 * de planes o fallos de una selección única.
 */
export type SubsetPlanResult = {
  mode: 'single' | 'batch' | 'none';
  plans: PlannedSubset[];
  skipped: Array<{folderLabel: string; reason: string}>;
  error?: string;
};

/**
 * Nombre exacto requerido para el archivo de etiquetas oficiales.
 * La búsqueda de planes distingue mayúsculas y minúsculas.
 */
export const GROUND_TRUTH_NAME = 'ground_truth.json';
/**
 * Reconoce extensiones habituales de imagen sin distinguir mayúsculas.
 * No inspecciona el contenido ni certifica que el archivo pueda decodificarse.
 */
export function isDermoscopicImage(name: string): boolean {
  return /\.(jpe?g|png)$/i.test(name);
}
/**
 * Devuelve una copia ordenada por nombre sin alterar la colección de entrada.
 * La comparación ignora mayúsculas para producir un orden estable de listado,
 * aunque nombres que solo difieran en caja dependen del desempate del entorno.
 */
function ordered<T extends {name: string}>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}


/**
 * Clasifica la selección del usuario como subconjunto único, lote o inválida.
 * Si encuentra ground_truth.json en la raíz, exige imágenes soportadas y
 * etiqueta válida y genera un único plan. De lo contrario examina subcarpetas
 * en orden, registrando como omitidas las que carecen de etiquetas válidas o
 * imágenes. Devuelve error cuando no hay ningún plan elegible; no lee archivos
 * ni valida el contenido JSON, que se entrega ya resumido en ListedEntry.
 */
export function planSubsets(rootName: string, rootChildren: ListedEntry[]): SubsetPlanResult {
  
  const rootGroundTruth = rootChildren.find(item => !item.isDirectory && item.name === GROUND_TRUTH_NAME);
  if (rootGroundTruth) {
    const images = ordered(rootChildren.filter(item => !item.isDirectory && isDermoscopicImage(item.name)));
    if (!images.length) return {mode: 'none', plans: [], skipped: [], error: 'La carpeta no contiene imágenes .jpg, .jpeg ni .png.'};
    if (!rootGroundTruth.groundTruthValid) return {mode: 'none', plans: [], skipped: [], error: 'ground_truth.json no es válido o no se pudo leer.'};
    return {mode: 'single', plans: [{folderLabel: rootName || 'subconjunto', groundTruth: rootGroundTruth, images}], skipped: []};
  }

  const directories = rootChildren.filter(item => item.isDirectory && item.name.trim());
  const plans: PlannedSubset[] = [];
  const skipped: SubsetPlanResult['skipped'] = [];
  for (const directory of ordered(directories)) {
    const files = directory.children || [];
    const groundTruth = files.find(item => !item.isDirectory && item.name === GROUND_TRUTH_NAME);
    const images = ordered(files.filter(item => !item.isDirectory && isDermoscopicImage(item.name)));
    if (!groundTruth) {
      skipped.push({folderLabel: directory.name, reason: 'No se encontró ground_truth.json.'});
    } else if (!groundTruth.groundTruthValid) {
      skipped.push({folderLabel: directory.name, reason: 'ground_truth.json no es válido o no se pudo leer.'});
    } else if (!images.length) {
      skipped.push({folderLabel: directory.name, reason: 'Sin imágenes .jpg, .jpeg ni .png.'});
    } else {
      plans.push({folderLabel: directory.name, directoryUri: directory.uri, groundTruth, images});
    }
  }
  return plans.length
    ? {mode: 'batch', plans, skipped}
    : {mode: 'none', plans: [], skipped, error: 'No se encontraron subconjuntos elegibles en la carpeta seleccionada.'};
}

/**
 * Empareja imágenes con etiquetas por nombre de archivo y cuenta las no emparejadas.
 * Extrae el último segmento de cada nombre, elimina espacios exteriores y
 * conserva solo etiquetas explícitamente presentes; una etiqueta false es una
 * coincidencia válida. Devuelve pares originales con verdad booleana y el
 * número excluido, sin modificar imágenes ni mapa.
 */
export function matchGroundTruth<T extends {name: string}>(images: T[], labels: Map<string, boolean>) {
  
  const matched = images.flatMap(image => {
    const label = labels.get(image.name.trim().split('/').pop()!);
    return label === undefined ? [] : [{image, truth: label}];
  });
  return {matched, excluded: images.length - matched.length};
}
