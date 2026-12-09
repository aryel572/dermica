/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

import App from '../App';
import {storage, STORAGE_KEYS} from '../src/data/storage';
import {CONSENT_VERSION} from '../src/consent/constancia';

/**
 * Verifica que la aplicación presenta su encabezado cuando el consentimiento ya está aceptado.
 * Prepara almacenamiento con la versión vigente, monta el componente en el
 * renderer de pruebas y comprueba el texto principal; no valida navegación,
 * carga real de modelo ni servicios de red.
 */
test('renders correctly', async () => {
  await storage.setMany({
    [STORAGE_KEYS.consentAccepted]: 'true',
    [STORAGE_KEYS.consentVersion]: CONSENT_VERSION,
  });
  let tree: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<App />);
  });
  expect(tree!.root.findAll(node => node.props.children === 'APP_DERMICA').length).toBeGreaterThan(0);
});

