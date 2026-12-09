/**
 * Declara el contrato mínimo del módulo MaterialIcons para el tipado de la app.
 * Props hereda opciones comunes de Text y añade nombre/icono, tamaño y color;
 * no implementa el componente ni verifica en compilación la disponibilidad del glyph.
 */
declare module 'react-native-vector-icons/MaterialIcons' {
  import * as React from 'react';
  import {TextProps} from 'react-native';
  /**
   * Propiedades usadas por el icono como componente compatible con Text.
   * `name` es obligatorio; tamaño y color pueden omitirse para usar valores del componente.
   */
  type Props = TextProps & {name: string; size?: number; color?: string};
  /**
   * Tipo importable por defecto para el componente de iconos de Material.
   * La declaración solo informa al compilador y no aporta implementación en ejecución.
   */
  const MaterialIcons: React.ComponentType<Props>;
  export default MaterialIcons;
}

