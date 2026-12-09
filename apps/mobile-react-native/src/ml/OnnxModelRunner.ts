import './float16';
import {InferenceSession, Tensor} from 'onnxruntime-react-native';
import RNFS from 'react-native-fs';
import ImageResizer from 'react-native-image-resizer';
import {
  DecodedPrediction,
  ModelRunner,
  decodePrediction,
  MODEL_INPUT_SIZE,
  MODEL_MEAN,
  MODEL_STD,
} from './ModelRunner';
import {floatToF16Bits, f16BitsToFloat} from './float16';










/**
 * Adapta ONNX Runtime Mobile al contrato común de inferencia de Dermica.
 * Conserva una sesión activa y un contador de generación para cancelar cargas
 * obsoletas; prepara entradas desde bytes o rutas y libera temporales/sesiones
 * en las rutas de error. La imagen debe poder decodificarse por los módulos nativos.
 */
export class OnnxModelRunner implements ModelRunner {
  private session: InferenceSession | null = null;
  private generation = 0;

  /**
   * Libera cualquier sesión previa y carga un modelo ONNX en el proveedor CPU.
   * El contador de generación detecta una carga invalidada mientras se crea la
   * sesión: en ese caso libera la sesión recién creada y rechaza la operación.
   * Solo publica la sesión vigente cuando la solicitud conserva su generación.
   */
  async load(modelPath: string): Promise<void> {
    await this.release();
    const gen = ++this.generation;
    const session = await InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
    });
    if (gen !== this.generation) {
      await session.release().catch(() => undefined);
      throw new Error('La carga de la IA fue cancelada por una nueva solicitud.');
    }
    this.session = session;
  }

  /**
   * Prepara entrada desde bytes y ejecuta inferencia del modelo cargado.
   * Escribe temporalmente bytes a caché y delega imagen/tensor; si no hay sesión
   * genera error. La función no conserva el archivo temporal tras construir el
   * tensor y propaga fallos de lectura o decodificación.
   */
  async predict(imageBytes: Uint8Array): Promise<DecodedPrediction> {
    const session = this.session;
    if (!session) {
      throw new Error('La IA todavía no está cargada.');
    }
    const input = await this.buildInputTensor({bytes: imageBytes});
    return this.runTensor(session, input);
  }

  /**
   * Ejecuta inferencia usando directamente una ruta local de imagen.
   * Evita escribir nuevamente bytes en caché, pero exige sesión cargada y
   * depende de que la ruta sea legible por el reescalador nativo.
   */
  async predictFromPath(pathLocal: string): Promise<DecodedPrediction> {
    const session = this.session;
    if (!session) throw new Error('La IA todavía no está cargada.');
    return this.runTensor(session, await this.buildInputTensor({path: pathLocal}));
  }

  /**
   * Ejecuta el tensor, transforma logits binarios a probabilidad BCC y libera entrada.
   * Exige salida llamada `logits` con al menos dos valores y usa softmax estable
   * restando el máximo. El tensor se dispone en finally también si la sesión
   * falla; la predicción se decodifica mediante el umbral compartido.
   */
  private async runTensor(session: InferenceSession, input: Tensor): Promise<DecodedPrediction> {
    try {
      const outputs = await session.run({input});
      const logits = outputs.logits;
      if (!logits) {
        throw new Error('La salida `logits` no está presente en la IA.');
      }
      const values = toFloatArray(logits.data);
      if (values.length < 2) {
        throw new Error(`Se esperaban 2 logits; recibido ${values.length}.`);
      }
      const max = Math.max(values[0], values[1]);
      const expBcc = Math.exp(values[0] - max);
      const expNoBcc = Math.exp(values[1] - max);
      return decodePrediction(expBcc / (expBcc + expNoBcc));
    } finally {
      input.dispose?.();
    }
  }

  /**
   * Invalida cargas en curso, separa la sesión activa y la libera best-effort.
   * Incrementar generación impide que una creación asíncrona antigua vuelva a
   * instalar una sesión después de liberar; errores de release se ignoran.
   */
  async release(): Promise<void> {
    this.generation += 1;
    const session = this.session;
    this.session = null;
    if (session) {
      await session.release().catch(() => undefined);
    }
  }

  /**
   * Convierte bytes o archivo a tensor float16 normalizado con forma NCHW.
   * Para bytes crea JPEG temporal, reescala a tamaño fijo, decodifica RGB nativo,
   * valida la cantidad exacta de valores y normaliza con medias/desviaciones del
   * modelo. El finally elimina temporales propios y el archivo redimensionado;
   * una ruta de origen externa nunca se borra.
   */
  private async buildInputTensor(source: {bytes: Uint8Array} | {path: string}): Promise<Tensor> {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    const rawPath = 'bytes' in source ? `${RNFS.CachesDirectoryPath}/onnx-input-${stamp}.jpg` : source.path;
    let resizedPath = '';
    try {
      if ('bytes' in source) {
        try { await RNFS.writeFile(rawPath, bytesToBase64(source.bytes), 'base64'); }
        catch (error) { console.error(`[Dermica] ONNX etapa=writeFile rawPath=${rawPath}:`, error); throw error; }
      }
      let resized;
      try {
        resized = await ImageResizer.createResizedImage(
        rawPath.startsWith('file://') ? rawPath : `file://${rawPath}`,
        MODEL_INPUT_SIZE,
        MODEL_INPUT_SIZE,
        'JPEG',
        100,
        undefined,
        undefined,
        false,
          {mode: 'stretch'},
        );
      } catch (error) {
        console.error(`[Dermica] ONNX etapa=createResizedImage rawPath=${rawPath} outputDir=${RNFS.CachesDirectoryPath}:`, error);
        throw error;
      }
      const uri = resized.uri || `file://${resized.path}`;
      const path = uri.replace(/^file:\/\//, '');
      resizedPath = path;
      let rgb: Uint16Array;
      try {
        rgb = await decodeJpegToRgb(path);
      } catch (error) {
        console.error(`[Dermica] ONNX etapa=decodeJpegToRgb rawPath=${rawPath} decodedPath=${path}:`, error);
        throw error;
      }
      return new Tensor('float16', rgb, [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
    } finally {
      if ('bytes' in source) await RNFS.unlink(rawPath).catch(() => undefined);
      if (resizedPath && resizedPath !== rawPath) await RNFS.unlink(resizedPath).catch(() => undefined);
    }
  }
}

/**
 * Codifica bytes en Base64 estándar con relleno hasta múltiplos de tres.
 * Procesa entradas vacías y colas de uno/dos bytes sin leer fuera del búfer;
 * crea una cadena completa, por lo que su memoria crece proporcionalmente a
 * la entrada.
 */
function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    encoded += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    encoded += hasB ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
    encoded += hasC ? alphabet[c & 63] : '=';
  }
  return encoded;
}

/**
 * Normaliza salidas tipadas de ONNX a números de precisión JavaScript.
 * Distingue Float16Array de Uint16Array de bits half, convierte estos últimos
 * con el decodificador local y acepta arrays/vistas numéricas ordinarias.
 * Rechaza objetos no numéricos inesperados para no interpretar datos binarios
 * como logits.
 */
function toFloatArray(data: unknown): number[] {
  const F16 = (globalThis as unknown as {Float16Array?: new (length: number) => unknown}).Float16Array;
  if ((F16 && data instanceof F16) || data instanceof Uint16Array) {
    const isF16 = F16 ? data instanceof F16 : false;
    return Array.from(data as Iterable<number>).map((v: number) => (isF16 ? v : f16BitsToFloat(v)));
  }
  if (Array.isArray(data) || ArrayBuffer.isView(data)) {
    return Array.from(data as Iterable<number>);
  }
  throw new Error('La salida de la IA no es un tensor numérico esperado.');
}









/**
 * Solicita decodificación JPEG al módulo Android y devuelve RGB normalizado binary16.
 * Falla explícitamente si el módulo nativo no está disponible o el número de
 * canales no coincide con 224×224×3. Reordena RGB intercalado a CHW y usa
 * medias/desviaciones del modelo; la función no libera ni modifica el archivo.
 */
async function decodeJpegToRgb(path: string): Promise<Uint16Array> {
  const {NativeModules} = require('react-native') as typeof import('react-native');
  const pixels = NativeModules.ImagePixels as
    | {decodeJpegToRgb?: (p: string) => Promise<number[]>}
    | undefined;
  if (!pixels?.decodeJpegToRgb) {
    throw new Error(
      'El decodificador de imágenes nativo (ImagePixels) no está disponible en esta compilación.',
    );
  }
  const raw = await pixels.decodeJpegToRgb(path);
  const expected = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE * 3;
  if (raw.length !== expected) {
    throw new Error(`La imagen decodificada tiene ${raw.length} valores; se esperaban ${expected}.`);
  }
  const out = new Uint16Array(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE * 3);
  const pixelCount = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
  for (let i = 0; i < raw.length; i++) {
    const channel = i % 3;
    const pixel = Math.floor(i / 3);
    const normalized = (raw[i] / 255 - MODEL_MEAN[channel]) / MODEL_STD[channel];
    out[channel * pixelCount + pixel] = floatToF16Bits(normalized);
  }
  return out;
}

