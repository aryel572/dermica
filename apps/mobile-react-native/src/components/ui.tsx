import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import {AppColors, spacing, typography} from '../theme/theme';

/**
 * Estilos estructurales compartidos por los componentes visuales de esta carpeta.
 * Los colores se inyectan durante el renderizado y las dimensiones proceden del
 * tema para que las mismas reglas funcionen en ambas paletas.
 */
const u = StyleSheet.create({
  screen: {flex: 1}, content: {padding: spacing.screen, gap: spacing.md, width: '100%', maxWidth: spacing.contentMaxWidth, alignSelf: 'center'},
  headline: {fontSize: typography.headline, fontWeight: '400'}, title: {fontSize: typography.title, fontWeight: '500'}, body: {fontSize: typography.body, lineHeight: 20},
  card: {borderRadius: spacing.cardRadius, padding: spacing.lg, gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, elevation: 2},
  button: {minHeight: spacing.buttonHeight, borderRadius: 24, borderWidth: 1, paddingHorizontal: spacing.xl, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch'},
  buttonText: {fontSize: typography.body, fontWeight: '500'}, icon: {marginRight: spacing.sm}, disclaimer: {fontSize: typography.small},
  nav: {height: spacing.navHeight, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingBottom: 4},
  navItem: {flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2},
  navLabel: {fontSize: 12, fontWeight: '500'},
});
/**
 * Exporta la hoja común para pantallas que requieren combinar sus estilos.
 * La referencia es la misma usada internamente por los componentes de UI.
 */
export const uiStyles = u;

/**
 * Aplica color de superficie y ocupa el espacio disponible para una pantalla.
 * Recibe nodos hijos ya compuestos y no mantiene estado ni modifica su contenido.
 * La gestión de navegación y áreas seguras permanece en el componente padre.
 */
export function Screen({children, c}: {children: React.ReactNode; c: AppColors}) {
  return <View style={[u.screen, {backgroundColor: c.surface}]}>{children}</View>;
}
/**
 * Encapsula contenido desplazable con espaciado común y gestos de teclado atendidos.
 * El desplazamiento pertenece al ScrollView; la pantalla padre conserva el
 * control de la navegación y del área segura.
 */
export function ScrollPage({children}: {children: React.ReactNode}) {
  return <ScrollView contentContainerStyle={u.content} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}
/**
 * Muestra encabezado normal o compacto usando el color primario del tema.
 * El modo compacto usa estilo de título y el modo normal estilo de encabezado.
 */
export function Heading({children, c, small = false}: {children: React.ReactNode; c: AppColors; small?: boolean}) {
  return <Text style={[small ? u.title : u.headline, {color: c.primary}]}>{children}</Text>;
}
/**
 * Renderiza texto corporal con color por defecto y estilo opcional del llamador.
 * El estilo suministrado se aplica al final y puede sobreescribir propiedades
 * visuales predeterminadas.
 */
export function Body({children, c, style}: {children: React.ReactNode; c: AppColors; style?: object}) {
  return <Text style={[u.body, {color: c.onSurface}, style]}>{children}</Text>;
}
/**
 * Presenta contenido agrupado sobre tarjeta con borde y superficie del tema.
 * El estilo opcional permite ajustes locales sin cambiar el esquema de color.
 */
export function Card({children, c, style}: {children: React.ReactNode; c: AppColors; style?: object}) {
  return <View style={[u.card, {backgroundColor: c.card, borderColor: c.outline}, style]}>{children}</View>;
}
/**
 * Construye botón accesible con variantes delineada, deshabilitada y peligrosa.
 * Recibe acción del llamador y comunica pulsación/bloqueo mediante estilo;
 * React Native evita interacción cuando disabled es verdadero.
 */
export function Button({label, icon, c, onPress, outline = false, disabled = false, danger = false}: {
  label: string; icon?: string; c: AppColors; onPress: () => void; outline?: boolean; disabled?: boolean; danger?: boolean;
}) {
  const ink = danger ? c.error : c.primary;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({pressed}) => [
    u.button, {backgroundColor: outline ? 'transparent' : ink, borderColor: ink, opacity: disabled ? 0.45 : pressed ? 0.78 : 1},
  ]}>
    {icon ? <MaterialIcons name={icon} size={20} color={outline ? ink : c.onPrimary} style={u.icon}/> : null}
    <Text style={[u.buttonText, {color: outline ? ink : c.onPrimary}]}>{label}</Text>
  </Pressable>;
}
/**
 * Presenta el aviso de que la aplicación no sustituye el diagnóstico profesional.
 * El texto es fijo y comparte tipografía de aviso con el resto de interfaces.
 */
export function Disclaimer({c}: {c: AppColors}) {
  return <Card c={c}><Body c={c} style={u.disclaimer}>Esta aplicación apoya la decisión médica; no sustituye el diagnóstico profesional.</Body></Card>;
}
/**
 * Renderiza navegación inferior para inicio, historial y configuración.
 * Marca la pestaña activa mediante estado accesible y color y delega la
 * navegación al padre; sus rutas quedan limitadas por el tipo de entrada.
 */
export function RootBar({c, route, navigate}: {c: AppColors; route: 'Home' | 'History' | 'Settings'; navigate: (route: 'Home' | 'History' | 'Settings') => void}) {
  const entries = [
    {name: 'Home' as const, icon: 'home', label: 'Inicio'},
    {name: 'History' as const, icon: 'history', label: 'Historial'},
    {name: 'Settings' as const, icon: 'settings', label: 'Configuración'},
  ];
  return <View style={[u.nav, {backgroundColor: c.card, borderColor: c.outline}]}>
    {entries.map(item => <Pressable key={item.name} accessibilityRole="tab" accessibilityState={{selected: route === item.name}} onPress={() => navigate(item.name)} style={u.navItem}>
      <MaterialIcons name={item.icon} size={24} color={route === item.name ? c.primary : c.variant}/>
      <Text style={[u.navLabel, {color: route === item.name ? c.primary : c.variant}]}>{item.label}</Text>
    </Pressable>)}
  </View>;
}

