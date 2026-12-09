jest.mock('../src/data/storage', () => ({
  storage: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
  },
  STORAGE_KEYS: {history: 'history_events'},
}));

import {addHistory, clearHistory, deleteHistoryEntry, getHistory, updateHistorySubset} from '../src/data/history';
import {storage} from '../src/data/storage';

const mocked = storage as unknown as {
  getItem: jest.Mock<Promise<string | null>, [string]>;
  setItem: jest.Mock<Promise<void>, [string, string]>;
};

/**
 * Reinicia los dobles de almacenamiento antes de cada caso aislado.
 * Configura respuestas vacías por omisión para que las pruebas no compartan
 * datos persistidos ni llamadas de una ejecución anterior.
 */
beforeEach(() => {
  mocked.getItem.mockReset();
  mocked.setItem.mockReset();
  mocked.getItem.mockResolvedValue(null);
  mocked.setItem.mockResolvedValue(undefined);
});

/**
 * Comprueba persistencia de evento de imagen y orden cronológico descendente.
 * Valida campos escritos y simula dos fechas para confirmar que la lectura
 * ordena por fecha, no por orden de almacenamiento.
 */
test('persists Room-equivalent image event and reads newest first', async () => {
  const item = await addHistory({
    kind: 'image', imageName: 'lesion.jpg', verdict: 'BCC',
    confidence: 0.82, rawProbability: 0.82,
  });
  expect(item.id).toEqual(expect.any(Number));
  const written = JSON.parse(mocked.setItem.mock.calls[0][1]);
  expect(written[0]).toMatchObject({kind: 'image', imageName: 'lesion.jpg', verdict: 'BCC', confidence: 0.82});

  mocked.getItem.mockResolvedValue(JSON.stringify([
    {...item, id: 1, createdAt: 10},
    {...item, id: 2, createdAt: 20},
  ]));
  expect((await getHistory()).map(row => row.id)).toEqual([2, 1]);
});

/**
 * Verifica que fallos de inferencia se guardan como INVALID con error y URI local.
 * Relee el JSON simulado para comprobar que estos registros no se descartan por
 * el validador de eventos del historial.
 */
test('persists INVALID image events (no validas) with imageUri and reads them back', async () => {
  const item = await addHistory({
    kind: 'image', imageName: 'foto.jpg', verdict: 'INVALID',
    confidence: 0, rawProbability: 0, error: 'La imagen decodificada tiene 12 valores',
    imageUri: 'file:///cache/foto.jpg',
  });
  const written = JSON.parse(mocked.setItem.mock.calls[0][1]);
  expect(written[0]).toMatchObject({kind: 'image', verdict: 'INVALID', imageName: 'foto.jpg', imageUri: 'file:///cache/foto.jpg'});
  mocked.getItem.mockResolvedValue(JSON.stringify([{...item, id: 3, createdAt: 30}]));
  const rows = await getHistory();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({verdict: 'INVALID', error: 'La imagen decodificada tiene 12 valores', imageUri: 'file:///cache/foto.jpg'});
});

/**
 * Comprueba recuperación defensiva ante JSON de historial sintácticamente corrupto.
 * El contenido inválido produce lista vacía en lugar de bloquear la pantalla.
 */
test('corrupt JSON is treated as empty history', async () => {
  mocked.getItem.mockResolvedValue('{bad');
  await expect(getHistory()).resolves.toEqual([]);
});

/**
 * Verifica eliminación de un evento y borrado total del historial local.
 * Inspecciona la última serialización escrita después de cada operación para
 * confirmar que solo queda la entrada conservada y luego el array vacío.
 */
test('deletes a single local history entry and clears all entries', async () => {
  mocked.getItem.mockResolvedValue(JSON.stringify([
    {id: 4, createdAt: 4, kind: 'image', imageName: 'a.jpg', verdict: 'BCC', confidence: 1, rawProbability: 1},
    {id: 5, createdAt: 5, kind: 'image', imageName: 'b.jpg', verdict: 'BCC', confidence: 1, rawProbability: 1},
  ]));
  await deleteHistoryEntry(4);
  expect(JSON.parse(mocked.setItem.mock.calls.at(-1)![1])).toMatchObject([{id: 5}]);
  await clearHistory();
  expect(mocked.setItem.mock.calls.at(-1)![1]).toBe('[]');
});

/**
 * Comprueba ciclo de subconjunto pendiente/validado y compatibilidad con agregado antiguo.
 * Persiste imágenes y estado pendiente, modifica etiquetas conservando ID/fecha,
 * y finalmente verifica que la lectura acepta una entrada histórica sin lista
 * de imágenes ni campos nuevos opcionales.
 */
test('roundtrips pending subset, updates same event, and accepts legacy aggregate subset', async () => {
  const pending = await addHistory({
    kind: 'subset', folderLabel: 'subset_001', imageCount: 1, excludedCount: 0,
    ta: 0, nfs: 0, peo: 0, tp: 0, tn: 0, fp: 0, fn: 0,
    validationStatus: 'PENDING',
    images: [{name: 'ISIC_0024572.jpg', uri: 'file:///cache/image.jpg', modelDiagnosis: 'BCC', officialDiagnosis: 'BCC', doctorDiagnosis: null}],
    modelFailures: 0,
  });
  const savedPending = JSON.parse(mocked.setItem.mock.calls.at(-1)![1]);
  mocked.getItem.mockResolvedValue(JSON.stringify(savedPending));
  expect(await getHistory()).toMatchObject([{id: pending.id, validationStatus: 'PENDING', images: [{doctorDiagnosis: null}]}]);
  const updated = await updateHistorySubset(pending.id, event => ({
    ...event, validationStatus: 'VALIDATED', imageCount: 1, tp: 1, ta: 100,
    images: event.images?.map(image => ({...image, doctorDiagnosis: 'BCC'})),
  }));
  expect(updated).toMatchObject({id: pending.id, createdAt: pending.createdAt, validationStatus: 'VALIDATED'});
  const savedUpdated = JSON.parse(mocked.setItem.mock.calls.at(-1)![1]);
  mocked.getItem.mockResolvedValue(JSON.stringify([...savedUpdated, {
    kind: 'subset', id: 88, createdAt: 1, folderLabel: 'legacy', imageCount: 1,
    excludedCount: 0, ta: 100, nfs: 0, peo: 0, tp: 1, tn: 0, fp: 0, fn: 0,
  }]));
  expect(await getHistory()).toHaveLength(2);
});

