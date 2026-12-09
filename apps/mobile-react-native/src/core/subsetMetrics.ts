
/**
 * Conteos enteros de verdaderos/falsos positivos y negativos de una matriz binaria.
 * Se mantienen separados por clase para derivar métricas de validación.
 */
export type ConfusionTotals = {tp: number; tn: number; fp: number; fn: number};
/**
 * Métricas derivadas junto con los conteos originales de la matriz.
 * TA y PEO son porcentajes; NFS conserva el conteo de falsos positivos.
 */
export type SubsetMetrics = ConfusionTotals & {ta: number; nfs: number; peo: number};

/**
 * Deriva exactitud porcentual, conteo de falsos positivos y omisión BCC desde la matriz.
 * TA usa todos los casos computados; PEO usa TP+FN como denominador y NFS
 * conserva FP como entero. Denominadores cero producen 0 para evitar valores
 * no finitos. La función confía en que los conteos de entrada sean coherentes.
 */
export function computeSubsetMetrics(totals: ConfusionTotals): SubsetMetrics {
  
  const n = totals.tp + totals.tn + totals.fp + totals.fn;
  return {
    ...totals,
    ta: n === 0 ? 0 : ((totals.tp + totals.tn) / n) * 100,
    nfs: totals.fp,
    peo: totals.tp + totals.fn === 0 ? 0 : (totals.fn / (totals.tp + totals.fn)) * 100,
  };
}

/**
 * Convierte un objeto de etiquetas JSON a mapa de nombre de archivo y clase BCC.
 * Rechaza valores que no sean objeto o que no contengan ninguna etiqueta textual
 * utilizable; valores vacíos/no string individuales se ignoran. El nombre se
 * reduce al último segmento y etiquetas distintas de BCC se representan como
 * false, por lo que quien genera el JSON debe limitar sus valores a clases válidas.
 */
export function classifyGroundTruth(value: unknown): Map<string, boolean> {
  
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('ground_truth.json no es válido.');
  }
  const result = new Map<string, boolean>();
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    result.set(key.trim().split('/').pop()!, raw.trim() === 'BCC');
  }
  if (!result.size) throw new Error('ground_truth.json no contiene ninguna etiqueta válida.');
  return result;
}

/**
 * Decodifica JSON y delega la comprobación estructural a classifyGroundTruth.
 * Convierte errores de sintaxis en mensaje funcional en español y conserva los
 * errores de validación semántica para distinguir archivo ilegible de etiquetas vacías.
 */
export function decodeGroundTruth(json: string): Map<string, boolean> {
  
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new Error('ground_truth.json no es un objeto JSON válido.'); }
  return classifyGroundTruth(data);
}
