import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {BackHandler} from 'react-native';
import ConsentScreen from '../src/consent/ConsentScreen';
import {AppColors} from '../src/theme/theme';
import {CONSENT_SECTIONS, CONSENT_VERSION} from '../src/consent/constancia';

const colors = {
  surface: '#fff', onSurface: '#000', primary: '#123456', onPrimary: '#fff',
  outline: '#888', card: '#eee', error: '#b00',
} as unknown as AppColors;

/**
 * Comprueba identidad/versionado y elementos obligatorios de la constancia visible.
 * Verifica declaración inicial, autores y ausencia de marcas de borrador/formulario
 * incompleto; no modifica el texto presentado al usuario.
 */
test('constancia formal v1 begins with the acceptance declaration and includes both app authors', () => {
  const content = CONSENT_SECTIONS.flatMap(section => [section.title || '', ...section.paragraphs]).join('\n');
  expect(CONSENT_VERSION).toBe('formal-2026-12-08-v1');
  expect(CONSENT_SECTIONS[0].paragraphs[0]).toMatch(/^Por medio de la presente/);
  expect(content).not.toMatch(/borrador/i);
  expect(content).not.toMatch(/[#*`]/);
  expect(content).toContain('MEZA CORDOVA ARYEL ORLANDO');
  expect(content).toContain('MUGA PONCE FRANCO NICOLAS');
  expect(content).not.toMatch(/Firma:|Fecha:/);
});

/**
 * Comprueba que aceptar está bloqueado hasta marcar lectura.
 * Monta la pantalla con colores de prueba, activa el control accesible y observa
 * el cambio de la propiedad disabled sin depender del dispositivo.
 */
test('accept remains disabled until the reading checkbox is checked', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<ConsentScreen c={colors} onAccept={jest.fn()} error={null}/>);
  });
  const acceptButton = () => tree!.root.find(node => node.props.accessibilityLabel === 'Acepto');
  expect(acceptButton().props.disabled).toBe(true);
  const checkbox = tree!.root.find(node => node.props.accessibilityRole === 'checkbox');
  await ReactTestRenderer.act(() => checkbox.props.onPress());
  expect(acceptButton().props.disabled).toBe(false);
});

/**
 * Verifica que la ruta de rechazo invoca la salida de la aplicación.
 * Sustituye el handler nativo con un doble y restaura el mock al terminar.
 */
test('reject closes the app', async () => {
  const close = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
  let tree: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<ConsentScreen c={colors} onAccept={jest.fn()} error={null}/>);
  });
  const rejectButton = tree!.root.find(node => node.props.accessibilityLabel === 'No acepto');
  await ReactTestRenderer.act(() => rejectButton.props.onPress());
  expect(close).toHaveBeenCalledTimes(1);
  close.mockRestore();
});
/**
 * Agrupa casos de contenido y acciones de consentimiento en la pantalla.
 * Los dobles aíslan la interfaz de preferencias persistentes y APIs del sistema.
 */
