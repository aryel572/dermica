import {NativeModules, Platform} from 'react-native';

export class Sha256UnavailableError extends Error {
  /**
   * Construye el error tipado para plataformas o compilaciones sin módulo SHA-256.
   * El nombre permite que el gestor del modelo distinga falta de capacidad de
   * un hash incorrecto o de un fallo ordinario de lectura.
   */
  constructor() {
    super('El cálculo nativo SHA-256 no está disponible en esta plataforma.');
    this.name = 'Sha256UnavailableError';
  }
}

type Sha256NativeModule = {sha256File: (path: string) => Promise<string>};

/**
 * Solicita al módulo nativo Android el SHA-256 hexadecimal de un archivo.
 * Rechaza inmediatamente en plataformas distintas de Android o si falta el
 * método nativo; devuelve la promesa del módulo sin ocultar fallos de E/S.
 */
export function sha256File(path: string): Promise<string> {
  if (Platform.OS !== 'android') throw new Sha256UnavailableError();
  const module = NativeModules.Sha256File as Sha256NativeModule | undefined;
  if (!module?.sha256File) throw new Sha256UnavailableError();
  return module.sha256File(path);
}

