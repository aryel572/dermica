/**
 * Convierte un número JavaScript de precisión simple a la representación binaria IEEE 754 binary16.
 * Maneja NaN, infinitos, cero con signo, subnormales, desbordamiento y redondeo
 * aproximado al más cercano; devuelve los 16 bits como entero sin signo. La
 * entrada se redondea primero a binary32 mediante DataView, como exige el camino
 * de conversión implementado.
 */
export function floatToF16Bits(value: number): number {
  if (Number.isNaN(value)) return 0x7e00;
  if (!Number.isFinite(value)) return value > 0 ? 0x7c00 : 0xfc00;
  if (value === 0) return 0x8000;
  const buffer = new DataView(new ArrayBuffer(4));
  buffer.setFloat32(0, value, false);
  const bits32 = buffer.getUint32(0, false);
  const sign = (bits32 >> 16) & 0x8000;
  let exponent = ((bits32 >> 23) & 0xff) - 112;
  let fraction = bits32 & 0x007fffff;
  fraction += 0x00000fff + ((bits32 >> 13) & 1);
  if (fraction & 0x00800000) {
    fraction = 0;
    if (++exponent >= 31) return sign | 0x7c00;
    return sign | (exponent << 10) | (fraction >> 13);
  }
  if (exponent >= 31) return sign | 0x7c00;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    fraction |= 0x00800000;
    return sign | Math.round(fraction / 2 ** (13 - exponent));
  }
  return sign | (exponent << 10) | (fraction >> 13);
}

/**
 * Decodifica un patrón de 16 bits binary16 a número JavaScript.
 * Admite valores normales, subnormales, ceros con signo, infinitos y NaN; la
 * entrada se interpreta enmascarando signo, exponente y fracción, por lo que
 * bits fuera de los 16 inferiores se ignoran.
 */
export function f16BitsToFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x03ff;
  if (exponent === 0) return sign * (fraction / 1024) * 2 ** -14;
  if (exponent === 31) return fraction === 0 ? sign * Infinity : NaN;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

type Source<T> = ArrayLike<T> | Iterable<T>;
type MapFn<T> = (value: T, index: number) => number;

class Float16ArrayPolyfill {
  [index: number]: number;
  static readonly BYTES_PER_ELEMENT = 2;
  readonly BYTES_PER_ELEMENT = 2;
  private readonly words: Uint16Array;

  /**
   * Crea almacenamiento binary16 por longitud o vista sobre ArrayBuffer.
   * Rechaza longitudes negativas/fraccionarias y offsets no alineados; las
   * vistas comparten el buffer y los accesos indexados del proxy convierten
   * transparentemente entre number y palabra de 16 bits.
   */
  constructor(length: number);
  constructor(buffer: ArrayBuffer, byteOffset?: number, length?: number);
  constructor(bufferOrLength: number | ArrayBuffer, byteOffset = 0, length?: number) {
    if (typeof bufferOrLength === 'number') {
      if (!Number.isInteger(bufferOrLength) || bufferOrLength < 0) {
        throw new RangeError('Invalid Float16Array length');
      }
      this.words = new Uint16Array(new ArrayBuffer(bufferOrLength * 2));
    } else {
      if (byteOffset % 2 !== 0 || byteOffset < 0 || byteOffset > bufferOrLength.byteLength) {
        throw new RangeError('Invalid Float16Array byteOffset');
      }
      this.words = length === undefined
        ? new Uint16Array(bufferOrLength, byteOffset)
        : new Uint16Array(bufferOrLength, byteOffset, length);
    }
    return new Proxy(this, {
      get: (target, property, receiver) => {
        const index = indexFromProperty(property, target.words.length);
        return index === null ? Reflect.get(target, property, receiver) : f16BitsToFloat(target.words[index]);
      },
      set: (target, property, value, receiver) => {
        const index = indexFromProperty(property, target.words.length);
        if (index === null) return Reflect.set(target, property, value, receiver);
        target.words[index] = floatToF16Bits(Number(value));
        return true;
      },
    });
  }

  /**
   * Expone el ArrayBuffer subyacente compartido por esta vista.
   * Las escrituras realizadas por otros vistas sobre el mismo buffer son visibles.
   */
  get buffer(): ArrayBuffer { return this.words.buffer as ArrayBuffer; }
  /**
   * Devuelve el desplazamiento en bytes de esta vista dentro del búfer.
   * El valor refleja el byteOffset configurado al crear la vista.
   */
  get byteOffset(): number { return this.words.byteOffset; }
  /**
   * Devuelve el tamaño ocupado por las palabras binary16 de la vista.
   * Cada elemento ocupa dos bytes y una vista parcial informa solo su extensión.
   */
  get byteLength(): number { return this.words.byteLength; }
  /**
   * Devuelve el número de elementos binary16 accesibles desde esta vista.
   * Los índices fuera de ese rango no se consideran propiedades de elemento.
   */
  get length(): number { return this.words.length; }

  /**
   * Devuelve un iterador de valores decodificados en orden de índice.
   * Cada acceso atraviesa el proxy y convierte la palabra almacenada a número,
   * sin copiar ni alterar el búfer subyacente.
   */
  *[Symbol.iterator](): IterableIterator<number> {
    for (let i = 0; i < this.length; i++) yield this[i];
  }

  /**
   * Crea una matriz binary16 a partir de una fuente iterable o indexable.
   * Copia valores, aplica opcionalmente una función con índice y redondea cada
   * resultado al escribirlo. Las conversiones numéricas inválidas siguen las
   * reglas de Number y del codificador binary16.
   */
  static from<T>(source: Source<T>, mapFn?: MapFn<T>): Float16ArrayPolyfill {
    const values = Array.from(source);
    const result = new Float16ArrayPolyfill(values.length);
    for (let i = 0; i < values.length; i++) result[i] = mapFn ? mapFn(values[i], i) : Number(values[i]);
    return result;
  }
}

/**
 * Reconoce propiedades que representan índices decimales canónicos dentro de longitud.
 * Rechaza propiedades no string, formas como `01` y posiciones fuera de rango;
 * no verifica enteros negativos porque la expresión regular los excluye.
 */
function indexFromProperty(property: PropertyKey, length: number): number | null {
  if (typeof property !== 'string' || !/^(0|[1-9]\d*)$/.test(property)) return null;
  const index = Number(property);
  return index < length ? index : null;
}

const globalWithFloat16 = globalThis as typeof globalThis & {Float16Array?: typeof Float16ArrayPolyfill};
if (!globalWithFloat16.Float16Array) globalWithFloat16.Float16Array = Float16ArrayPolyfill;

export {Float16ArrayPolyfill as Float16Array};

