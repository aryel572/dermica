import {decodeOutput} from '../src/ml/ModelRunner';
import {computeSubsetMetrics, decodeGroundTruth} from '../src/core/subsetMetrics';
import {SERVER_ROUTES} from '../src/config/server';
import {decodeBase64} from '../src/core/base64';

/**
 * Agrupa comprobaciones de equivalencia del decodificador de salida del modelo.
 * Las entradas controladas cubren umbral, confianza y formas no admitidas.
 */
describe('OutputDecoder equivalence', () => {
  /**
   * Comprueba salida sigmoid escalar, umbral, confianza, recorte y forma inválida.
   * Los valores incluyen BCC, No-BCC, probabilidad sobre uno y una salida de dos
   * logits que este decodificador no acepta.
   */
  test('binary sigmoid threshold and confidence', () => {
    expect(decodeOutput([0.95])).toEqual({
      probabilities: {BCC: 0.95, NO_BCC: 0.050000000000000044},
      verdict: 'BCC', confidence: 0.95,
    });
    expect(decodeOutput([0.2]).verdict).toBe('NO_BCC');
    expect(decodeOutput([0.2]).confidence).toBeCloseTo(0.2); 
    expect(decodeOutput([1.2]).probabilities.BCC).toBe(1);
    expect(() => decodeOutput([0, 1])).toThrow();
  });
});

/**
 * Agrupa pruebas de métricas, verdad oficial, rutas y conversión Base64.
 * Los casos son unitarios y no consultan el servicio remoto.
 */
describe('subset logic', () => {
  /**
   * Verifica extracción de nombre base, reconocimiento exacto de BCC e ignorancia de etiquetas inválidas.
   * También comprueba que una raíz JSON que no sea objeto se rechaza.
   */
  test('matches reference basename and exact BCC, skips bad labels', () => {
    expect(decodeGroundTruth('{"folder/a.jpg":"BCC","b.jpg":"bcc","bad":null}')).toEqual(
      new Map([['a.jpg', true], ['b.jpg', false]]),
    );
    expect(() => decodeGroundTruth('[]')).toThrow();
  });
  /**
   * Comprueba TA/NFS/PEO y el caso sin ningún conteo.
   * Los resultados esperados fijan denominadores y previenen NaN al validar
   * subconjuntos vacíos.
   */
  test('calculates TA, NFS, PEO and handles empty counts', () => {
    expect(computeSubsetMetrics({tp: 7, tn: 2, fp: 1, fn: 3})).toEqual({
      tp: 7, tn: 2, fp: 1, fn: 3, ta: (9 / 13) * 100, nfs: 1, peo: 30,
    });
    expect(computeSubsetMetrics({tp: 0, tn: 0, fp: 0, fn: 0}).ta).toBe(0);
  });
});

/**
 * Verifica construcción de rutas del Worker y conversión Base64 de bytes.
 * Se comprueban las rutas estáticas junto con la conservación de separadores
 * al codificar path y la reconstrucción exacta de cuatro octetos.
 */
test('Worker model paths encode each path segment and base64 decodes bytes', () => {
  expect(SERVER_ROUTES.model('mobile/v1/model.onnx')).toBe('/models/mobile/v1/model.onnx');
  expect(SERVER_ROUTES.download('mobile/v1/model.onnx')).toBe('/download/mobile/v1/model.onnx');
  expect(SERVER_ROUTES.latestVersion).toBe('/mobile/models/latest');
  expect(SERVER_ROUTES.downloadLatest).toBe('/mobile/models/latest/download');
  expect([...decodeBase64('AQID/w==')]).toEqual([1, 2, 3, 255]);
});

