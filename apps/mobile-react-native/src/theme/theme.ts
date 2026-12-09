import {useColorScheme} from 'react-native';

/**
 * Define paletas claras y oscuras con roles semánticos usados por componentes.
 * Los valores son cadenas CSS hexadecimales y no incluyen selección de esquema;
 * esa decisión corresponde al hook que sigue.
 */
export const colors = {
  light: {primary: '#0F766E', onPrimary: '#FFFFFF', surface: '#F8FAFC', onSurface: '#0F172A', variant: '#475569', error: '#B91C1C', card: '#FFFFFF', outline: '#CBD5E1', secondary: '#64748B', tertiary: '#0F766E', success: '#0F766E'},
  dark: {primary: '#14B8A6', onPrimary: '#04211E', surface: '#0F172A', onSurface: '#E2E8F0', variant: '#94A3B8', error: '#F87171', card: '#1E293B', outline: '#475569', secondary: '#94A3B8', tertiary: '#5EEAD4', success: '#5EEAD4'},
} as const;
/**
 * Contrato tipado de colores requeridos para renderizar pantallas y estados.
 * Los roles permanecen como cadenas para consumirse directamente en estilos.
 */
export type AppColors = {primary: string; onPrimary: string; surface: string; onSurface: string; variant: string; error: string; card: string; outline: string; secondary: string; tertiary: string; success: string};
/**
 * Escala común de dimensiones espaciales, radios y alturas de controles.
 * Sus literales se mantienen constantes para conservar tipos estrechos.
 */
export const spacing = {xs: 4, sm: 8, md: 12, lg: 16, screen: 20, xl: 24, cardRadius: 12, imageRadius: 16, buttonHeight: 40, navHeight: 80, contentMaxWidth: 520} as const;
/**
 * Tamaños tipográficos compartidos por encabezados, texto y elementos pequeños.
 * Las pantallas aplican sus roles al construir estilos.
 */
export const typography = {headline: 28, title: 18, body: 14, small: 12, display: 24} as const;
/**
 * Selecciona la paleta correspondiente al esquema de color del sistema.
 * Si el sistema no informa modo oscuro usa la paleta clara; no persiste una
 * selección manual ni altera el esquema del dispositivo.
 */
export function useAppColors(): AppColors {
  return useColorScheme() === 'dark' ? colors.dark : colors.light;
}

