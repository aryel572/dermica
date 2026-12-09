import {f16BitsToFloat, Float16Array, floatToF16Bits} from '../src/ml/float16';

/**
 * Agrupa verificaciones de conversión, asignación, vistas y construcción de valores.
 * Los casos fijan comportamiento observable del polyfill sin depender de ONNX Runtime.
 */
describe('Float16Array polyfill', () => {
  /**
   * Comprueba ida y vuelta entre números representables, subnormal y valor redondeado.
   * El margen permite la cuantización binary16 y los ejemplos incluyen signo y
   * fracción no exacta.
   */
  test.each([
    [0, 0],
    [1, 1],
    [-1, -1],
    [0.5, 0.5],
    [-2.5, -2.5],
    [3.14, 3.140625],
    [2 ** -24, 2 ** -24],
  ])('converts %s through FP16', (value, expected) => {
    expect(f16BitsToFloat(floatToF16Bits(value))).toBeCloseTo(expected, 6);
  });

  /**
   * Valida longitud asignada, tamaño en bytes, valor inicial y acceso indexado.
   * También comprueba que una asignación se almacena y devuelve como binary16.
   */
  it('supports allocated length and indexed values', () => {
    const values = new Float16Array(2);
    expect(values.byteLength).toBe(4);
    expect(values[0]).toBe(0);
    values[1] = -2.5;
    expect(values[1]).toBe(-2.5);
  });

  /**
   * Comprueba que una vista respeta desplazamiento y comparte escrituras con el búfer.
   * El valor escrito directamente como palabra se observa a través del acceso
   * numérico de la vista.
   */
  it('views an ArrayBuffer at byteOffset and reads native-written bytes', () => {
    const buffer = new ArrayBuffer(8);
    const values = new Float16Array(buffer, 2, 2);
    expect(values.byteOffset).toBe(2);
    values[0] = 1;
    new Uint16Array(buffer)[1] = floatToF16Bits(3.14);
    expect(values[0]).toBeCloseTo(3.14, 2);
  });

  /**
   * Verifica construcción estática desde fuente y aplicación del mapeo con índice.
   * La conversión resultante se observa iterando los valores del polyfill.
   */
  it('constructs values with from()', () => {
    const values = Float16Array.from([1, 2], (v, i) => v + i);
    expect(Array.from(values)).toEqual([1, 3]);
  });
});

