/* Esta decodificación empaqueta grupos de seis bits para reconstruir bytes;
 * las operaciones bit a bit son parte del formato Base64 y no se pueden evitar. */
/* eslint-disable no-bitwise */
/**
 * Decodifica una cadena Base64 a bytes, ignorando caracteres no pertenecientes al alfabeto.
 * Devuelve solo los bytes efectivamente reconstruidos, de modo que el relleno
 * final no genere valores de más. Admite cadenas vacías y espacios/separadores
 * insertados; no valida estrictamente el orden o cantidad de `=` y por ello
 * entradas malformadas pueden decodificarse parcialmente en vez de fallar.
 */
export function decodeBase64(value: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = value.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let accumulator = 0, bits = 0, offset = 0;
  for (const char of clean) {
    accumulator = (accumulator << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[offset++] = (accumulator >> bits) & 255;
    }
  }
  return out.subarray(0, offset);
}

