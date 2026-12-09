/* eslint-disable no-void -- explicitly mark intentionally unawaited lifecycle/event-handler promises. */

import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Alert, Image, NativeModules, Platform, Pressable, StatusBar, Text, TextInput, View} from 'react-native';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import {DarkTheme, DefaultTheme, NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator, NativeStackScreenProps} from '@react-navigation/native-stack';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {Asset, launchImageLibrary} from 'react-native-image-picker';
import RNFS from 'react-native-fs';
import {DecodedPrediction, ModelRunner} from './src/ml/ModelRunner';
import {OnnxModelRunner} from './src/ml/OnnxModelRunner';
import {AppColors, useAppColors} from './src/theme/theme';
import {Body, Button, Card, Disclaimer, Heading, RootBar, ScrollPage, Screen, uiStyles} from './src/components/ui';
import {addHistory, clearHistory, deleteHistoryEntry, getHistory, HistoryEvent, HistorySubset, updateHistorySubset} from './src/data/history';
import {deleteInstalledModel, downloadAndInstall, DownloadProgress, installedModel, InstalledModel, modelReleaseApi} from './src/data/modelManager';
import {storage, STORAGE_KEYS} from './src/data/storage';
import {decodeBase64} from './src/core/base64';
import ConsentScreen from './src/consent/ConsentScreen';
import SurveyScreen from './src/survey/SurveyScreen';
import {CONSENT_VERSION} from './src/consent/constancia';
import {SurveyTrigger} from './src/data/survey';
import DoctorValidationScreen from './src/subset/DoctorValidationScreen';
import {calculateDoctorValidation, canValidateDoctorSubset, Diagnosis, probableDiagnosisText, SavedValidationResult, ValidationGroup, ValidationImage} from './src/core/doctorValidation';
import {SERVER_BASE_URL} from './src/config/server';
import {normalizeSelections, subsetCatalogLabel} from './src/core/subsetSubmission';

type Routes = {
  Home: undefined; History: undefined; Settings: undefined;
  Result: {image: Asset; prediction: Awaited<ReturnType<ModelRunner['predict']>>};
  Subset: undefined;
  Validation: {groups: ValidationGroup[]; batch: boolean; skipped: Array<{folderLabel: string; reason: string}>};
  Survey: {triggerType: SurveyTrigger; destination: EvaluationDestination};
};
type EvaluationDestination =
  | {name: 'Result'; params: Routes['Result']}
  | {name: 'Back'};
type SubsetSummary = SavedValidationResult;
type ModelStatus = 'CHECKING' | 'READY' | 'NO_MODEL' | 'FAILED' | 'COPYING';
type State = {
  c: AppColors; status: ModelStatus; model: InstalledModel | null; loadError: string | null;
  history: HistoryEvent[]; progress: DownloadProgress | null; releaseError: string | null;
  runner: ModelRunner; refreshHistory: () => Promise<void>; refreshModel: () => Promise<void>;
  runImage: (asset: Asset) => Promise<DecodedPrediction | undefined>; download: () => Promise<void>;
  removeModel: () => Promise<void>;
};
const AppContext = createContext<State | null>(null);
const Stack = createNativeStackNavigator<Routes>();
/**
 * Recupera el contexto global de la aplicación y exige que el consumidor esté
 * dentro de su proveedor. Devuelve el estado y las operaciones compartidas;
 * si se usa fuera del árbol principal lanza un error inmediatamente, evitando
 * que componentes rendericen con dependencias silenciosamente ausentes.
 */
function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext no está disponible');
  return value;
}

/**
 * Inicializa consentimiento, modelo e historial y monta el árbol de navegación.
 * Conserva el ejecutor durante la vida del componente, carga consentimiento de
 * forma asíncrona y solo inicializa modelo/historial tras aceptación vigente.
 * El consentimiento persistido incluye versión para invalidarlo al actualizar
 * el texto. Los errores de lectura impiden asumir aceptación; el desmontaje
 * libera el ejecutor. Expone en contexto acciones de descarga, inferencia y
 * borrado, y muestra consentimiento antes de permitir las rutas de la app.
 */
export default function App() {
  const c = useAppColors();
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [status, setStatus] = useState<ModelStatus>('CHECKING');
  const [model, setModel] = useState<InstalledModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const runner = useMemo<ModelRunner>(() => new OnnxModelRunner(), []);
  const refreshHistory = useCallback(async () => setHistory(await getHistory()), []);
  const refreshModel = useCallback(async () => {
    setStatus('CHECKING');
    let current: InstalledModel | null;
    try {
      current = await installedModel();
    } catch (error) {
      setStatus('FAILED');
      setLoadError(error instanceof Error ? error.message : 'No se pudo cargar la IA.');
      return;
    }
    setModel(current);
    if (!current) { setStatus('NO_MODEL'); setLoadError(null); return; }
    try {
      await runner.load(current.path);
      setStatus('READY'); setLoadError(null);
    } catch (error) {
      setStatus('READY');
      setLoadError(error instanceof Error ? error.message : 'No se pudo cargar la IA.');
    }
  }, [runner]);
  const runImage = async (asset: Asset) => {
    if (status !== 'READY' || !model || loadError) {
      if (model) {
        
      } else {
        Alert.alert('IA no disponible', loadError || 'Revisa Configuración para descargar la IA.');
        return;
      }
    }
    const imageName = asset.fileName || null;
    const imageUri = asset.uri || undefined;
    try {
      if (!asset.uri) throw new Error('No se pudo leer la imagen seleccionada.');
      let path: string;
      try {
        path = Platform.OS === 'android'
          ? await (NativeModules.ImagePixels as {
              copyContentUriToCache: (sourceUri: string, name: string) => Promise<string>;
            }).copyContentUriToCache(asset.uri, imageName || 'imagen.jpg')
          : decodeURIComponent(asset.uri.replace(/^file:\/\//, ''));
      } catch (error) {
        throw new Error(`Copia de imagen fallida: ${error instanceof Error ? error.message : String(error)}`);
      }
      const prediction = runner.predictFromPath
        ? await runner.predictFromPath(path)
        : await runner.predict(decodeBase64(await RNFS.readFile(path, 'base64')));
      if (!prediction || !Number.isFinite(prediction.probabilities?.BCC)) {
        throw new Error('La IA no devolvió una probabilidad válida.');
      }
      const item = await addHistory({kind: 'image', imageName, verdict: prediction.verdict, confidence: prediction.confidence, rawProbability: prediction.probabilities.BCC, imageUri});
      setHistory(current => [item, ...current]);
      
      return prediction;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error inesperado al procesar la imagen.';
      console.error(`[Dermica] Falló inferencia de imagen única ${imageName || ''}:`, error);
      
      try {
        const item = await addHistory({kind: 'image', imageName, verdict: 'INVALID', confidence: 0, rawProbability: 0, error: message, imageUri});
        setHistory(current => [item, ...current]);
      } catch {
        
      }
      Alert.alert('Imagen no válida', `${message}\n\nQuedó registrada en el historial como no válida.`);
      return undefined;
    }
  };
  const download = useCallback(async () => {
    setStatus('COPYING'); setProgress({bytesRead: 0, totalBytes: null}); setReleaseError(null);
    try {
      const next = await downloadAndInstall(setProgress);
      setModel(next); setStatus('READY');
      try { await runner.load(next.path); setLoadError(null); }
      catch (e) { setLoadError(e instanceof Error ? e.message : 'No se pudo cargar la IA.'); }
    } catch (error) {
      setStatus(model ? 'READY' : 'FAILED');
      setReleaseError(error instanceof Error ? error.message : 'Error inesperado al descargar la IA.');
    } finally { setProgress(null); }
  }, [model, runner]);
  const removeModel = useCallback(async () => {
    await runner.release();
    await deleteInstalledModel();
    setModel(null); setLoadError(null); setStatus('NO_MODEL');
  }, [runner]);
  useEffect(() => {
    void (async () => {
      try {
        const [accepted, version] = await Promise.all([
          storage.getItem(STORAGE_KEYS.consentAccepted),
          storage.getItem(STORAGE_KEYS.consentVersion),
        ]);
        setConsentAccepted(accepted === 'true' && version === CONSENT_VERSION);
      } catch {
        setConsentAccepted(false);
      } finally {
        setConsentChecked(true);
      }
    })();
  }, []);
  const acceptConsent = async () => {
    setConsentError(null);
    try {
      await storage.setMany({
        [STORAGE_KEYS.consentAccepted]: 'true',
        [STORAGE_KEYS.consentVersion]: CONSENT_VERSION,
      });
      setConsentAccepted(true);
    } catch {
      setConsentError('No se pudo guardar la aceptación. Inténtalo de nuevo.');
    }
  };
  useEffect(() => {
    if (!consentAccepted) return;
    void refreshHistory();
    void refreshModel();
    return () => { void runner.release(); };
  }, [consentAccepted, refreshHistory, refreshModel, runner]);
  const state: State = {c, status, model, loadError, history, progress, releaseError, runner, refreshHistory, refreshModel, runImage, download, removeModel};
  if (!consentChecked || !consentAccepted) {
    return <SafeAreaProvider><ConsentScreen c={c} onAccept={() => void acceptConsent()} error={consentError}/></SafeAreaProvider>;
  }
  return <SafeAreaProvider><AppContext.Provider value={state}>
    <StatusBar barStyle={c.surface === '#0F172A' ? 'light-content' : 'dark-content'}/>
    <NavigationContainer theme={{...(c.surface === '#0F172A' ? DarkTheme : DefaultTheme), dark: c.surface === '#0F172A', colors: {...(c.surface === '#0F172A' ? DarkTheme.colors : DefaultTheme.colors), primary: c.primary, background: c.surface, card: c.card, text: c.onSurface, border: c.outline, notification: c.error}}}>
      <Stack.Navigator initialRouteName="Home" screenOptions={{headerShown: false, contentStyle: {backgroundColor: c.surface}, animation: 'slide_from_right'}}>
        <Stack.Screen name="Home" component={HomeScreen}/>
        <Stack.Screen name="History" component={HistoryScreen}/>
        <Stack.Screen name="Settings" component={SettingsScreen}/>
        <Stack.Screen name="Result" component={ResultScreen}/>
        <Stack.Screen name="Subset" component={SubsetScreen}/>
        <Stack.Screen name="Validation" component={ValidationRouteScreen}/>
        <Stack.Screen name="Survey" component={SurveyRouteScreen} options={{gestureEnabled: false}}/>
      </Stack.Navigator>
    </NavigationContainer>
  </AppContext.Provider></SafeAreaProvider>;
}

type SurveyRouteProps = NativeStackScreenProps<Routes, 'Survey'>;
/**
   * Enruta la finalización de encuesta al destino que inició el flujo.
   * Para un destino de retorno vuelve a la pantalla anterior; para resultado
   * reemplaza la ruta actual y entrega sus parámetros. Esto evita dejar la
   * encuesta en la pila de navegación tras completar el formulario.
 */
function SurveyRouteScreen({route, navigation}: SurveyRouteProps) {
  const {c} = useApp();
  const continueToResult = () => {
    const destination = route.params.destination;
    if (destination.name === 'Back') navigation.goBack();
    else navigation.replace('Result', destination.params);
  };
  return <SurveyScreen c={c} triggerType={route.params.triggerType} onComplete={continueToResult}/>;
}

type ValidationRouteProps = NativeStackScreenProps<Routes, 'Validation'>;
/**
   * Conecta la pantalla de validación con persistencia local y servicio remoto.
   * Para subconjuntos remotos envía etiquetas normalizadas y versiones al Worker,
   * acepta el conflicto de «ya validado» solo si el servidor devuelve métricas,
   * y persiste la validación en historial. Para conjuntos locales usa métricas
   * del resultado calculado. Tras una validación puede activar encuesta pendiente
   * y al terminar dirige al historial; los errores remotos se propagan a la vista.
 */
function ValidationRouteScreen({route, navigation}: ValidationRouteProps) {
  const {c, refreshHistory} = useApp();
  const onValidate = async (_group: ValidationGroup, result: ReturnType<typeof calculateDoctorValidation>): Promise<SubsetSummary> => {
    let metrics = result.metrics;
    let totals = result.totals;
    if (_group.subsetId) {
      const response = await fetch(`${SERVER_BASE_URL}/subsets/${encodeURIComponent(_group.subsetId)}/validations`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({selections: normalizeSelections(_group.images), appVersion: '0.0.1', consentVersion: CONSENT_VERSION}),
      });
      const body = await response.json().catch(() => ({})) as {detail?: string; metrics?: {tp: number; tn: number; fp: number; fn: number; ta: number; nfs: number; peo: number}};
      if (!response.ok && response.status !== 409) {
        throw new Error(response.status === 400 ? 'La selección no cubre correctamente todas las imágenes.' : body.detail || 'No se pudo enviar la validación. Comprueba tu conexión.');
      }
      if (!body.metrics) throw new Error('El servidor no devolvió las métricas de validación.');
      totals = {tp: body.metrics.tp, tn: body.metrics.tn, fp: body.metrics.fp, fn: body.metrics.fn};
      metrics = {...totals, ta: body.metrics.ta, nfs: body.metrics.nfs, peo: body.metrics.peo};
      if (response.status === 409) Alert.alert('Ya validado', 'Este subconjunto ya fue validado', [{text: 'Aceptar'}]);
    }
    const summary: SubsetSummary = {...result, totals, metrics, historySaved: false};
    const updated = _group.historyId === undefined ? null : await updateHistorySubset(_group.historyId, event => ({
      ...event,
      images: (event.images || []).map(image => {
        const validated = _group.images.find(candidate => candidate.name === image.name);
        return validated ? {...image, doctorDiagnosis: validated.doctorDiagnosis} : image;
      }),
      validationStatus: 'VALIDATED',
      imageCount: result.processed, excludedCount: result.excluded, modelFailures: result.modelFailures,
      ...metrics, ...totals,
    }));
    if (updated) summary.historySaved = true;
    else {
      await addHistory({
        kind: 'subset',
        folderLabel: result.folderLabel,
        imageCount: result.processed,
        excludedCount: result.excluded,
        ...metrics, ...totals, validationStatus: 'VALIDATED',
      });
      summary.historySaved = true;
    }
    await refreshHistory();
    return summary;
  };
  const onAfterValidate = async (_summary: SubsetSummary) => {
    if (await storage.getItem(STORAGE_KEYS.surveyCompleted) !== 'true') {
      navigation.navigate('Survey', {triggerType: 'subset', destination: {name: 'Back'}});
    }
  };
  const onFinish = (_completed: SubsetSummary[]) => {
    navigation.navigate('History');
  };
  return <DoctorValidationScreen
    c={c}
    groups={route.params.groups}
    batch={route.params.batch}
    skipped={route.params.skipped}
    onValidate={onValidate}
    onAfterValidate={onAfterValidate}
    onFinish={summaries => onFinish(summaries as SubsetSummary[])}
  />;
}

type HomeProps = NativeStackScreenProps<Routes, 'Home'>;
/**
   * Presenta acceso a inferencia individual y participación en subconjuntos.
   * El selector acepta una fotografía y, si la inferencia devuelve resultado,
   * abre primero encuesta cuando todavía no fue completada. Los errores de
   * galería se muestran como alerta y el botón de imagen permanece deshabilitado
   * si el modelo no está listo.
 */
function HomeScreen({navigation}: HomeProps) {
  const {c, status, loadError, runImage} = useApp();
  const pickImage = async () => {
    const response = await launchImageLibrary({mediaType: 'photo', selectionLimit: 1, includeBase64: false, quality: 1});
    if (response.errorCode) Alert.alert('No se pudo abrir la galería', response.errorMessage || response.errorCode);
    else if (response.assets?.[0]) {
      const prediction = await runImage(response.assets[0]);
      if (prediction) {
        const params = {image: response.assets[0], prediction};
        if (await storage.getItem(STORAGE_KEYS.surveyCompleted) !== 'true') {
          navigation.navigate('Survey', {triggerType: 'image', destination: {name: 'Result', params}});
        } else {
          navigation.navigate('Result', params);
        }
      }
    }
  };
  const ready = status === 'READY' && !loadError;
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollPage>
    <Heading c={c}>APP_DERMICA</Heading>
    <Body c={c} style={{color: c.variant}}>Apoyo al tamizaje de carcinoma basocelular</Body>
    <Disclaimer c={c}/>
    <ModelStatus c={c}/>
    <Card c={c}>
      <Body c={c} style={uiStyles.title}>Imagen única</Body>
      <Body c={c} style={{color: c.variant}}>Elige una imagen dermatoscópica y obtén el resultado del tamizaje.</Body>
      {loadError ? <Body c={c} style={{color: c.error}}>{loadError}</Body> : !ready && <Body c={c} style={{color: c.error}}>{modelStatusText(status)}</Body>}
      <Button c={c} label="Subir imagen" icon="image" onPress={() => void pickImage()} disabled={!ready}/>
    </Card>
    <Card c={c}>
      <Body c={c} style={uiStyles.title}>Participar en validación</Body>
      <Body c={c} style={{color: c.variant}}>Ayuda a validar subconjuntos con apoyo de la IA para medir su utilidad.</Body>
      <Button c={c} label="Participar en validación" icon="folder" outline onPress={() => navigation.navigate('Subset')}/>
    </Card>
  </ScrollPage><RootBar c={c} route="Home" navigate={route => navigation.reset({index: 0, routes: [{name: route}]})}/></SafeAreaView></Screen>;
}

/**
   * Traduce estado interno del modelo a etiqueta y color visible.
   * Distingue carga/preparación, disponibilidad y error de integridad; un
   * modelo marcado READY con error de carga no se presenta como listo.
 */
function ModelStatus({c}: {c: AppColors}) {
  const {status, loadError} = useApp();
  const color = status === 'READY' && !loadError ? c.success : status === 'CHECKING' || status === 'COPYING' ? c.secondary : c.error;
  const label = status === 'CHECKING' ? 'Comprobando IA…' : status === 'COPYING' ? 'Preparando IA…' : status === 'READY' && !loadError ? 'IA lista' : status === 'FAILED' ? 'Error de integridad de la IA' : 'IA no disponible';
  return <Card c={c}><Body c={c} style={{color}}>{label}</Body></Card>;
}
/**
   * Devuelve el mensaje contextual para estados que bloquean inferencia.
   * CHECKING/COPYING se agrupan como preparación, FAILED indica verificación
   * fallida y cualquier otro estado no listo conduce a Configuración.
 */
function modelStatusText(status: ModelStatus) {
  if (status === 'CHECKING' || status === 'COPYING') return 'Preparando la IA, un momento…';
  if (status === 'FAILED') return 'No se pudo verificar la IA. Revisa Configuración.';
  return 'IA no disponible. Revisa Configuración.';
}

type HistoryProps = NativeStackScreenProps<Routes, 'History'>;
/**
   * Muestra historial local de imágenes y subconjuntos con expansión y borrado.
   * Al enfocarse vuelve a leer datos persistidos; las etiquetas profesionales
   * pendientes se guardan mediante actualización del evento. El borrado pide
   * confirmación y solo afecta el dispositivo. Los registros de imagen inválida
   * se distinguen y no presentan probabilidades como si fueran inferencias válidas.
 */
function HistoryScreen({navigation}: HistoryProps) {
  const {c, history, refreshHistory} = useApp();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [imageExpanded, setImageExpanded] = useState<Record<string, boolean>>({});
  const updateSubset = async (id: number, mutate: (event: HistorySubset) => HistorySubset) => {
    await updateHistorySubset(id, mutate);
    await refreshHistory();
  };
  const deleteOne = (id: number) => Alert.alert('Borrar del historial', 'Esta entrada se eliminará solo de este dispositivo.', [
    {text: 'Cancelar', style: 'cancel'},
    {text: 'Borrar', style: 'destructive', onPress: () => { void deleteHistoryEntry(id).then(refreshHistory); }},
  ]);
  const deleteAll = () => Alert.alert('Borrar todo', 'Se eliminarán todas las entradas locales del historial.', [
    {text: 'Cancelar', style: 'cancel'},
    {text: 'Borrar todo', style: 'destructive', onPress: () => { void clearHistory().then(refreshHistory); }},
  ]);
  useEffect(() => { const unsub = navigation.addListener('focus', () => { void refreshHistory(); }); return unsub; }, [navigation, refreshHistory]);
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollPage>
    <Heading c={c}>Historial</Heading>
    {!!history.length && <Button c={c} label="Borrar todo" icon="delete" outline danger onPress={deleteAll}/>}
    {!history.length ? <Card c={c}><Body c={c}>Todavía no hay predicciones</Body></Card> : history.map(item => {
      const key = `${item.id}-${item.createdAt}`;
      const isOpen = !!expanded[key];
      return <Card c={c} key={key}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Borrar ${item.kind === 'image' ? item.imageName || 'imagen' : item.folderLabel} del historial`} onPress={() => deleteOne(item.id)} style={{alignSelf: 'flex-end', padding: 6}}>
          <MaterialIcons name="delete" size={22} color={c.error}/>
        </Pressable>
        {item.kind === 'image' ? <>
          <Pressable accessibilityRole="button" accessibilityLabel={`${isOpen ? 'Contraer' : 'Desplegar'} ${item.imageName || 'imagen'}`} onPress={() => setExpanded(current => ({...current, [key]: !current[key]}))} style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            {item.imageUri ? <Image source={{uri: item.imageUri}} accessibilityLabel="Miniatura de la imagen evaluada" resizeMode="cover" style={{width: 56, height: 56, borderRadius: 8}}/> : null}
            <View style={{flex: 1, gap: 6}}>
              <Body c={c} style={uiStyles.title}>{item.imageName || 'Imagen'}</Body>
              <Chip label={item.verdict === 'BCC' ? 'BCC' : item.verdict === 'INVALID' ? 'No válida' : 'No-BCC'} c={c} positive={item.verdict === 'NO_BCC'}/>
              <Body c={c} style={{color: c.variant}}>{new Date(item.createdAt).toLocaleString()}</Body>
            </View>
            <MaterialIcons name={isOpen ? 'expand-less' : 'expand-more'} size={24} color={c.primary}/>
          </Pressable>
          {isOpen && <>
            {item.imageUri ? <Image source={{uri: item.imageUri}} accessibilityLabel="Imagen evaluada" resizeMode="contain" style={{width: '100%', height: 240, borderRadius: 12}}/> : <Body c={c} style={{color: c.variant}}>Sin imagen guardada para esta lectura.</Body>}
            {item.verdict === 'INVALID' ? <>
              <Body c={c}>Imagen no válida: la IA no pudo procesarla como dermoscópica.</Body>
              {item.error ? <Body c={c} style={{color: c.variant}}>{item.error}</Body> : null}
            </> : <>
              <Body c={c}>Confianza: {(item.confidence * 100).toFixed(1)} %</Body>
              <Body c={c}>Probabilidad BCC: {(item.rawProbability * 100).toFixed(1)} %</Body>
              <Body c={c}>Probabilidad No-BCC: {((1 - item.rawProbability) * 100).toFixed(1)} %</Body>
            </>}
          </>}
        </> : <>
          <Pressable accessibilityRole="button" accessibilityLabel={`${isOpen ? 'Contraer' : 'Desplegar'} ${item.folderLabel}`} onPress={() => setExpanded(current => ({...current, [key]: !current[key]}))} style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
            <MaterialIcons name="folder" size={36} color={c.primary}/>
            <View style={{flex: 1, gap: 5}}>
              <Body c={c} style={uiStyles.title}>{item.folderLabel}</Body>
              <Chip label={item.validationStatus === 'PENDING' ? 'Pendiente de validación' : 'Validado'} c={c} positive={item.validationStatus !== 'PENDING'}/>
              <Body c={c}>{item.imageCount} imágenes procesadas · {item.excludedCount} sin etiqueta · {new Date(item.createdAt).toLocaleString()}</Body>
            </View>
            <MaterialIcons name={isOpen ? 'expand-less' : 'expand-more'} size={24} color={c.primary}/>
          </Pressable>
          {isOpen && <>
            {item.images?.map((image, index) => {
              const imageKey = `${key}-${index}`;
              const open = !!imageExpanded[imageKey];
              return <View key={imageKey} style={{gap: 8, marginTop: 12}}>
                <Pressable onPress={() => setImageExpanded(current => ({...current, [imageKey]: !current[imageKey]}))} style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
                  <Image source={{uri: image.uri}} resizeMode="cover" style={{width: 56, height: 56, borderRadius: 8}}/>
                  <Body c={c} style={{flex: 1}}>{image.name}</Body>
                  <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={24} color={c.primary}/>
                </Pressable>
                {open && <>
                  <Image source={{uri: image.uri}} resizeMode="contain" style={{width: '100%', height: 220, borderRadius: 8}}/>
                  <Body c={c}>{probableDiagnosisText(image.modelDiagnosis, image.rawProbability)}</Body>
                  {item.validationStatus === 'PENDING' && image.officialDiagnosis !== null && <View style={{flexDirection: 'row', gap: 8}}>
                    {(['BCC', 'NO_BCC'] as const).map(diagnosis => <Pressable key={diagnosis} accessibilityRole="radio" accessibilityState={{checked: image.doctorDiagnosis === diagnosis}} onPress={() => void updateSubset(item.id, event => ({...event, images: event.images?.map((entry, i) => i === index ? {...entry, doctorDiagnosis: diagnosis} : entry)}))} style={{paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: c.primary, backgroundColor: image.doctorDiagnosis === diagnosis ? c.primary : 'transparent'}}>
                      <Text style={{color: image.doctorDiagnosis === diagnosis ? c.onPrimary : c.primary}}>{diagnosis === 'BCC' ? 'BCC' : 'No-BCC'}</Text>
                    </Pressable>)}
                  </View>}
                  <Body c={c}>Diagnóstico del doctor: {image.doctorDiagnosis || 'Sin seleccionar'}</Body>
                </>}
              </View>;
            })}
            {item.validationStatus === 'PENDING' && item.images && <Button c={c} label="Validar subconjunto" disabled={!canValidateDoctorSubset(item.images.map((image, index) => ({...image, id: `${item.id}-${index}`})))} onPress={() => void (async () => {
              const group = {folderLabel: item.folderLabel, images: item.images!.map((image, index) => ({...image, id: `${item.id}-${index}`}))};
              if (!canValidateDoctorSubset(group.images)) return;
              const result = calculateDoctorValidation(group);
              await updateSubset(item.id, event => ({...event, validationStatus: 'VALIDATED', imageCount: result.processed, excludedCount: result.excluded, modelFailures: result.modelFailures, ...result.metrics}));
            })()}/>}
            {item.validationStatus === 'VALIDATED' && <><Body c={c}>TA {item.ta.toFixed(1)} % · NFS {item.nfs} · PEO {item.peo.toFixed(1)} %</Body><Body c={c}>TP {item.tp} · TN {item.tn} · FP {item.fp} · FN {item.fn}</Body></>}
            {!item.images && <><Body c={c}>TA {item.ta.toFixed(1)} % · NFS {item.nfs} · PEO {item.peo.toFixed(1)} %</Body><Body c={c}>TP {item.tp} · TN {item.tn} · FP {item.fp} · FN {item.fn}</Body></>}
          </>}
        </>}
      </Card>;
    })}
  </ScrollPage><RootBar c={c} route="History" navigate={route => navigation.reset({index: 0, routes: [{name: route}]})}/></SafeAreaView></Screen>;
}

/**
   * Renderiza una etiqueta compacta con variante visual positiva o de error.
   * No transforma el texto ni mantiene estado; colores y mensaje se suministran
   * desde el componente llamador.
 */
function Chip({label, c, positive}: {label: string; c: AppColors; positive: boolean}) {
  return <View style={{alignSelf: 'flex-start', borderRadius: 16, backgroundColor: positive ? c.tertiary : c.error, paddingHorizontal: 12, paddingVertical: 5}}><Text style={{color: positive ? c.onPrimary : '#FFFFFF', fontWeight: '600'}}>{label}</Text></View>;
}

type SettingsProps = NativeStackScreenProps<Routes, 'Settings'>;
/**
   * Permite actualizar o eliminar el artefacto de IA instalado.
   * Consulta la última versión remota, evita descargar si coincide y delega la
   * instalación en el contexto. Muestra progreso y errores, conservando el
   * modelo vigente ante fallos de actualización cuando sigue listo.
 */
function SettingsScreen({navigation}: SettingsProps) {
  const {c, status, model, progress, releaseError, download, removeModel} = useApp();
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const ready = status === 'READY' && !!model;
  const checkUpdate = async () => {
    setChecking(true); setMessage('');
    try {
       const latest = await modelReleaseApi.latest();
      const installedVersion = model?.version ?? null;
      if (installedVersion && latest.version === installedVersion) {
        setMessage(`Ya tienes la última versión (${latest.version}).`);
        return;
      }
      await download();
      
      
      setMessage(`IA actualizada a la versión ${latest.version}. Ya está lista para usar.`);
    } catch (e) {
      
      if (!(model && status === 'READY' && !releaseError)) {
        setMessage(e instanceof Error ? e.message : 'Sin conexión con el servidor.');
      }
    } finally { setChecking(false); }
  };
  const confirmDelete = () => Alert.alert('Eliminar IA', 'Se eliminará la IA de este dispositivo. La aplicación quedará sin IA hasta que la descargues de nuevo desde el servidor.', [
    {text: 'Cancelar', style: 'cancel'},
    {text: 'Eliminar', style: 'destructive', onPress: () => { void removeModel(); }},
  ]);
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollPage>
    <Heading c={c}>Configuración</Heading>
    <Body c={c} style={uiStyles.title}>IA</Body>
    <ModelStatus c={c}/>
    {model && <Card c={c}>
      <Body c={c}>Versión instalada: {model.version}</Body>
      <Body c={c}>SHA-256: {model.sha256.slice(0, 8)}…</Body>
      <Button c={c} label="Eliminar IA" icon="delete" outline danger onPress={confirmDelete}/>
    </Card>}
    <Body c={c} style={uiStyles.title}>Actualización</Body>
    <Button c={c} label={checking || status === 'COPYING' ? 'Buscando…' : ready ? 'Buscar actualización' : 'Descargar IA'} icon="download" disabled={checking || status === 'COPYING'} onPress={() => void checkUpdate()}/>
    {progress && <Card c={c}>
      <Body c={c}>Descargando… {(progress.bytesRead / 1048576).toFixed(1)}{progress.totalBytes ? ` de ${(progress.totalBytes / 1048576).toFixed(1)} MB (${Math.floor(progress.bytesRead / progress.totalBytes * 100)}%)` : ' MB leídos'}</Body>
      <ActivityIndicator color={c.primary}/>
    </Card>}
    {!!message && <Body c={c} style={{color: releaseError ? c.error : c.primary}}>{releaseError || message}</Body>}
    {!!releaseError && <Body c={c} style={{color: c.error}}>{releaseError}</Body>}
    <Card c={c}><Body c={c} style={uiStyles.title}>Leyenda de siglas</Body>
      <Body c={c}>TA — Tasa de aciertos: proporción de imágenes clasificadas correctamente.</Body>
      <Body c={c}>NFS — Falsas sospechas: imágenes sin carcinoma reportadas con carcinoma.</Body>
      <Body c={c}>PEO — Errores de omisión: casos con carcinoma no detectados.</Body>
      <Body c={c}>TP — Verdaderos positivos · TN — Verdaderos negativos.</Body>
      <Body c={c}>FP — Falsos positivos · FN — Falsos negativos.</Body>
    </Card>
    <Button c={c} label="Volver a inicio" outline onPress={() => navigation.reset({index: 0, routes: [{name: 'Home'}]})}/>
  </ScrollPage><RootBar c={c} route="Settings" navigate={route => navigation.reset({index: 0, routes: [{name: route}]})}/></SafeAreaView></Screen>;
}

type ResultProps = NativeStackScreenProps<Routes, 'Result'>;
/**
   * Presenta la clase, confianza y probabilidades de una predicción válida.
   * Usa la etiqueta BCC para elegir texto/color, conserva la imagen si hay URI
   * y ofrece navegación a nueva lectura o historial. No reinterpreta la salida
   * del modelo ni comunica un diagnóstico clínico.
 */
function ResultScreen({route, navigation}: ResultProps) {
  const {c} = useApp();
  const {image, prediction} = route.params;
  const bcc = prediction.verdict === 'BCC';
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollPage>
    <Body c={c} style={{color: c.variant}}>{image.fileName || 'Imagen seleccionada'}</Body>
    {image.uri && <Image source={{uri: image.uri}} accessibilityLabel="Imagen analizada" resizeMode="cover" style={{width: 240, height: 240, alignSelf: 'center', borderRadius: 16}}/>}
    <Text style={{fontSize: 24, fontWeight: '700', textAlign: 'center', color: bcc ? c.error : c.primary}}>{bcc ? 'Carcinoma basocelular' : 'No carcinoma basocelular'}</Text>
    <Body c={c} style={{textAlign: 'center'}}>Confianza: {(prediction.confidence * 100).toFixed(1)} %</Body>
    <Card c={c}>
      <Body c={c}>Probabilidad BCC: {(prediction.probabilities.BCC * 100).toFixed(1)} %</Body>
      <Body c={c}>Probabilidad No-BCC: {(prediction.probabilities.NO_BCC * 100).toFixed(1)} %</Body>
    </Card>
    <Disclaimer c={c}/>
    <Button c={c} label="Otra imagen" onPress={() => navigation.reset({index: 0, routes: [{name: 'Home'}]})}/>
    <Button c={c} label="Ver historial" outline onPress={() => navigation.reset({index: 0, routes: [{name: 'History'}]})}/>
  </ScrollPage></SafeAreaView></Screen>;
}

type SubsetProps = NativeStackScreenProps<Routes, 'Subset'>;
type RemoteSubset = {id: string; imageCount: number; status: 'AVAILABLE' | 'VALIDATED'};
type RemoteSubsetManifest = {id: string; images: Array<{name: string; size_bytes: number; downloadUrl: string}>};
/**
   * Descubre subconjuntos remotos, descarga imágenes y prepara validación humana.
   * Comprueba manifiesto y estado de IA, predice imágenes individualmente y
   * registra como fallo aquellas descargas/lecturas que no se procesan. Luego
   * crea un evento pendiente y navega a la pantalla de juicio. Evita aperturas
   * concurrentes con `opening`; una falla general de catálogo/manifiesto se
   * presenta en pantalla y el estado de apertura siempre se limpia.
 */
function SubsetScreen({navigation}: SubsetProps) {
  const {c, status, history, runner, download, refreshHistory} = useApp();
  const [catalog, setCatalog] = useState<RemoteSubset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const refreshCatalog = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${SERVER_BASE_URL}/subsets`);
      if (!response.ok) throw new Error(`Error del servidor (${response.status}).`);
      const result: unknown = await response.json();
      if (!Array.isArray(result)) throw new Error('El catálogo recibido no es válido.');
      setCatalog(result as RemoteSubset[]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No se pudo cargar el catálogo.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => { void refreshCatalog(); });
    void refreshCatalog();
    return unsubscribe;
  }, [navigation, refreshCatalog]);
  const openSubset = async (subset: RemoteSubset) => {
    if (subset.status !== 'AVAILABLE' || opening) return;
    setOpening(subset.id); setError('');
    try {
      const response = await fetch(`${SERVER_BASE_URL}/subsets/${encodeURIComponent(subset.id)}`);
      if (!response.ok) throw new Error(`No se pudo cargar ${subset.id} (${response.status}).`);
      const manifest = await response.json() as RemoteSubsetManifest;
      if (manifest.id !== subset.id || !Array.isArray(manifest.images)) throw new Error('El manifiesto no es válido.');
      if (status !== 'READY') throw new Error('Descarga la IA antes de iniciar la validación.');
      const images: ValidationImage[] = [];
      const savedImages: NonNullable<HistorySubset['images']> = [];
      for (const [index, image] of manifest.images.entries()) {
        const destination = `${RNFS.CachesDirectoryPath}/${subset.id}-${index}-${image.name}`;
        try {
          const remote = `${SERVER_BASE_URL}${image.downloadUrl.startsWith('/') ? '' : '/'}${image.downloadUrl}`;
          const downloaded = await RNFS.downloadFile({fromUrl: remote, toFile: destination}).promise;
          if (downloaded.statusCode < 200 || downloaded.statusCode >= 300) throw new Error(`Descarga fallida (${downloaded.statusCode}).`);
          const uri = `file://${destination}`;
          const prediction = runner.predictFromPath
            ? await runner.predictFromPath(destination)
            : await runner.predict(decodeBase64(await RNFS.readFile(destination, 'base64')));
          const probability = prediction.probabilities.BCC;
          const diagnosis = prediction.verdict === 'BCC' ? 'BCC' : 'NO_BCC';
          images.push({id: `${subset.id}:${index}:${image.name}`, name: image.name, uri, modelDiagnosis: diagnosis, rawProbability: probability, officialDiagnosis: null, doctorDiagnosis: null});
          savedImages.push({name: image.name, uri, modelDiagnosis: diagnosis, officialDiagnosis: null, doctorDiagnosis: null, rawProbability: prediction.probabilities.BCC});
        } catch (failure) {
          const uri = `file://${destination}`;
          images.push({id: `${subset.id}:${index}:${image.name}`, name: image.name, uri, modelDiagnosis: null, officialDiagnosis: null, doctorDiagnosis: null});
          savedImages.push({name: image.name, uri, modelDiagnosis: null, officialDiagnosis: null, doctorDiagnosis: null, rawProbability: null});
          console.warn(`No se pudo procesar ${image.name}:`, failure);
        }
      }
      const pending = await addHistory({
        kind: 'subset', folderLabel: subset.id, subsetId: subset.id, imageCount: manifest.images.length, excludedCount: 0,
        ta: 0, nfs: 0, peo: 0, tp: 0, tn: 0, fp: 0, fn: 0,
        validationStatus: 'PENDING', images: savedImages,
        modelFailures: images.filter(image => image.modelDiagnosis === null).length,
      });
      if (pending.kind === 'subset') {
        await refreshHistory();
        navigation.navigate('Validation', {groups: [{folderLabel: subset.id, subsetId: subset.id, images, historyId: pending.id}], batch: false, skipped: []});
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No se pudo abrir el subconjunto.'); }
    finally { setOpening(null); }
  };
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollPage>
    <Heading c={c} small>Participar en validación</Heading>
    <Body c={c}>Un profesional de la salud valida subconjuntos con la IA como apoyo para medir su utilidad.</Body>
    {(status === 'NO_MODEL' || status === 'FAILED') && <Card c={c}>
      <Body c={c}>No tiene IA instalada</Body>
      <Button c={c} label="Descargar IA" icon="download" onPress={() => void download()}/>
    </Card>}
    <Button c={c} label="Refrescar catálogo" icon="refresh" outline disabled={loading} onPress={() => void refreshCatalog()}/>
    {loading && <ActivityIndicator color={c.primary}/>}
    {!!error && <Body c={c} style={{color: c.error}}>{error}</Body>}
    {!loading && !error && catalog.length === 0 && <Body c={c}>No hay subconjuntos disponibles.</Body>}
    {catalog.map(subset => {
      const inHistory = history.some(item => item.kind === 'subset' && item.folderLabel === subset.id);
      const label = subsetCatalogLabel(subset.status, inHistory);
      return <Card c={c} key={subset.id}>
        <Body c={c} style={uiStyles.title}>{subset.id}</Body><Body c={c}>{subset.imageCount} imágenes · {label}</Body>
        {label === 'Disponible' && <Button c={c} label={opening === subset.id ? 'Cargando…' : 'Participar'} disabled={!!opening} onPress={() => void openSubset(subset)}/>}
      </Card>;
    })}
    <Button c={c} label="Volver" outline onPress={() => navigation.goBack()}/>
  </ScrollPage></SafeAreaView></Screen>;
}

