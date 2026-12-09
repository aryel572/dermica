import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Modal} from 'react-native';
import DoctorValidationScreen from '../src/subset/DoctorValidationScreen';
import {AppColors} from '../src/theme/theme';
import {ValidationGroup} from '../src/core/doctorValidation';

const colors = {
  surface: '#fff', onSurface: '#000', primary: '#123456', onPrimary: '#fff',
  outline: '#888', card: '#eee', error: '#b00', variant: '#666',
} as unknown as AppColors;
const groups: ValidationGroup[] = [{
  folderLabel: 'Set A',
  images: [{
    id: 'a1', name: 'a.jpg', uri: 'file:///a.jpg',
     modelDiagnosis: 'NO_BCC', rawProbability: 0.23, officialDiagnosis: 'BCC', doctorDiagnosis: null,
  }],
}];

/**
 * Comprueba estados de expansión, selección, habilitación y visor en la pantalla de validación.
 * La única imagen parte sin juicio; el caso confirma que se requiere una
 * selección antes de validar y que inspección abre el modal.
 */
test('expands image card, starts with empty doctor selection, enables validation after choice, and opens viewer', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <DoctorValidationScreen
        c={colors}
        groups={groups}
        batch={false}
        skipped={[]}
        onValidate={jest.fn(async (_group, result) => ({...result, historySaved: true}))}
        onAfterValidate={jest.fn(async () => undefined)}
        onFinish={jest.fn()}
      />,
    );
  });
  expect(tree!.root.findByProps({accessibilityLabel: 'Validar subconjunto'}).props.disabled).toBe(true);
  await ReactTestRenderer.act(() => tree!.root.findByProps({accessibilityLabel: 'Expandir a.jpg'}).props.onPress());
  expect(tree!.root.findAll(node => String(node.type) === 'Text').some(node => JSON.stringify(node.props.children).includes('Es probable que sea No-BCC en un 77.0 %'))).toBe(true);
  expect(tree!.root.findAll(node => String(node.type) === 'Text').some(node => JSON.stringify(node.props.children).includes('Diagnóstico oficial:'))).toBe(false);
  expect(tree!.root.findAll(node => node.props.accessibilityRole === 'radio').every(node => node.props.accessibilityState.checked === false)).toBe(true);
  await ReactTestRenderer.act(() => tree!.root.findByProps({accessibilityLabel: 'Seleccionar BCC para a.jpg'}).props.onPress());
  expect(tree!.root.findByProps({accessibilityLabel: 'Validar subconjunto'}).props.disabled).toBe(false);
  await ReactTestRenderer.act(() => tree!.root.findByProps({accessibilityLabel: 'Inspeccionar a.jpg'}).props.onPress());
  expect(tree!.root.findByType(Modal).props.visible).toBe(true);
});

