import React, {useRef, useState} from 'react';
import {Image, Modal, Pressable, ScrollView, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import {Body, Button, Card, Heading, Screen, uiStyles} from '../components/ui';
import {AppColors} from '../theme/theme';
import {calculateDoctorValidation, canValidateDoctorSubset, Diagnosis, probableDiagnosisText, SavedValidationResult, ValidationGroup, ValidationImage} from '../core/doctorValidation';

/**
 * Datos y callbacks que conectan la pantalla con validación y almacenamiento.
 * `batch` exige completar cada grupo antes de finalizar; los callbacks pueden
 * rechazar promesas, lo que la pantalla presenta como error local.
 */
type Props = {
  c: AppColors;
  groups: ValidationGroup[];
  batch: boolean;
  skipped: Array<{folderLabel: string; reason: string}>;
  onValidate: (group: ValidationGroup, result: ReturnType<typeof calculateDoctorValidation>) => Promise<SavedValidationResult>;
  onAfterValidate: (summary: SavedValidationResult) => Promise<void>;
  onFinish: (summaries: SavedValidationResult[]) => void;
};

/**
 * Presenta imágenes agrupadas para juicio profesional y muestra métricas al validar.
 * Mantiene selecciones por grupo, impide editar un grupo ya guardado y captura
 * errores para mostrarlos sin cerrar la pantalla. En modo lote solo permite
 * finalizar cuando todos los grupos se validaron; también conserva carpetas
 * omitidas y visor ampliado con gesto de doble toque.
 */
export default function DoctorValidationScreen({c, groups: initialGroups, batch, skipped, onValidate, onAfterValidate, onFinish}: Props) {
  const [groups, setGroups] = useState(initialGroups);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState<Record<string, SavedValidationResult>>({});
  const [inspected, setInspected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const [error, setError] = useState('');
  const lastTap = useRef(0);
  const allValidated = groups.length > 0 && groups.every(group => !!saved[group.folderLabel]);
  /**
   * Actualiza el diagnóstico profesional de una imagen dentro del grupo indicado.
   * Crea nuevas referencias de estado para que React represente el cambio y deja
   * intactos grupos e imágenes no coincidentes.
   */
  const select = (folderLabel: string, imageId: string, diagnosis: Diagnosis) => {
    setGroups(current => current.map(group => group.folderLabel !== folderLabel ? group : {
      ...group,
      images: group.images.map(image => image.id === imageId ? {...image, doctorDiagnosis: diagnosis} : image),
    }));
  };
  /**
   * Calcula métricas y delega persistencia al llamador, guardando el resumen en estado.
   * Si cálculo, envío o callback posterior fallan, muestra el mensaje y no marca
   * el grupo como guardado; el error desconocido recibe un texto genérico.
   */
  const validate = async (group: ValidationGroup) => {
    setError('');
    try {
      const result = calculateDoctorValidation(group);
      const summary = await onValidate(group, result);
      setSaved(current => ({...current, [group.folderLabel]: summary}));
      await onAfterValidate(summary);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo validar el subconjunto.');
    }
  };
  /**
   * Alterna ampliación si dos pulsaciones ocurren en menos de 350 milisegundos.
   * La pulsación aislada solo registra el instante; el zoom permanece hasta un
   * nuevo doble toque.
   */
  const handleImageTap = () => {
    const now = Date.now();
    if (now - lastTap.current < 350) setZoom(value => !value);
    lastTap.current = now;
  };
  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollView contentContainerStyle={uiStyles.content}>
    <Heading c={c} small>Validación del diagnóstico</Heading>
    <Body c={c}>Revisa cada imagen y elige el diagnóstico del doctor. Tus selecciones se envían al servidor para calcular las métricas.</Body>
    {groups.map(group => {
      const result = saved[group.folderLabel];
      return <View key={group.folderLabel} style={{gap: 10}}>
        <Heading c={c} small>{group.folderLabel}</Heading>
        {group.images.map(image => <ImageCard
          key={image.id}
          image={image}
          c={c}
          expanded={!!expanded[image.id]}
          disabled={!!result}
          onExpand={() => setExpanded(current => ({...current, [image.id]: !current[image.id]}))}
          onSelect={diagnosis => select(group.folderLabel, image.id, diagnosis)}
          onInspect={() => {setZoom(false); setInspected(image.uri);}}
        />)}
        <Button c={c} label={result ? 'Subconjunto validado' : 'Validar subconjunto'} disabled={!!result || !canValidateDoctorSubset(group.images)} onPress={() => void validate(group)}/>
        {result && <Card c={c}>
          <Body c={c} style={uiStyles.title}>Resumen de {result.folderLabel}</Body>
          <Body c={c}>TA {result.metrics.ta.toFixed(1)} % · NFS {result.metrics.nfs} · PEO {result.metrics.peo.toFixed(1)} %</Body>
          <Body c={c}>TP {result.totals.tp} · TN {result.totals.tn} · FP {result.totals.fp} · FN {result.totals.fn} · Excluidas {result.excluded}</Body>
        </Card>}
      </View>;
    })}
    {skipped.map((item, index) => <Body key={`${item.folderLabel}-${index}`} c={c} style={{color: c.error}}>{item.folderLabel}: {item.reason}</Body>)}
    {!!error && <Body c={c} style={{color: c.error}}>{error}</Body>}
    {batch && <Button c={c} label="Finalizar lote" disabled={!allValidated} onPress={() => onFinish(groups.map(group => saved[group.folderLabel]).filter(Boolean))}/>}
    <Modal visible={!!inspected} transparent animationType="fade" onRequestClose={() => setInspected(null)}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{flex: 1, backgroundColor: '#000000'}}><Pressable accessibilityLabel="Cerrar visor" onPress={() => setInspected(null)} style={{flex: 1, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center'}}>
        {!!inspected && <Pressable onPress={handleImageTap}>
          <Image source={{uri: inspected}} resizeMode="contain" style={{width: '90%', height: '90%', transform: [{scale: zoom ? 2 : 1}]}}/>
        </Pressable>}
        <MaterialIcons name="close" size={32} color="#FFFFFF" style={{position: 'absolute', top: 40, right: 24}}/>
        <Text style={{position: 'absolute', bottom: 24, color: '#FFFFFF'}}>Doble toque para ampliar</Text>
      </Pressable></SafeAreaView>
    </Modal>
  </ScrollView></SafeAreaView></Screen>;
}

/**
 * Renderiza miniatura, detalle, sugerencia IA y controles para una imagen.
 * La expansión la controla el padre, los radios se desactivan tras validar y
 * selección/inspección se delegan mediante callbacks. La ausencia de predicción
 * se presenta como tal sin impedir el juicio profesional.
 */
function ImageCard({image, c, expanded, disabled, onExpand, onSelect, onInspect}: {
  image: ValidationImage; c: AppColors; expanded: boolean; disabled: boolean;
  onExpand: () => void; onSelect: (diagnosis: Diagnosis) => void; onInspect: () => void;
}) {
  return <Card c={c} style={{padding: 12}}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Expandir ${image.name}`} onPress={onExpand} style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
      <Image source={{uri: image.uri}} resizeMode="cover" style={{width: 64, height: 64, borderRadius: 8}}/>
      <View style={{flex: 1}}><Body c={c} style={uiStyles.title}>{image.name}</Body>
        {image.modelDiagnosis === null && <Body c={c} style={{color: c.error}}>La IA no produjo un diagnóstico sugerido</Body>}
      </View>
      <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={24} color={c.primary}/>
    </Pressable>
    {expanded && <>
      <Image source={{uri: image.uri}} resizeMode="contain" style={{width: '100%', height: 220, borderRadius: 8}}/>
      <Body c={c}>{probableDiagnosisText(image.modelDiagnosis, image.rawProbability)}</Body>
      <Body c={c}>Diagnóstico seleccionado</Body>
      <View style={{flexDirection: 'row', gap: 8}}>
        {(['BCC', 'NO_BCC'] as const).map(diagnosis => {
          const selected = image.doctorDiagnosis === diagnosis;
          return <Pressable key={diagnosis} accessibilityRole="radio" accessibilityLabel={`Seleccionar ${diagnosis} para ${image.name}`} accessibilityState={{checked: selected}} disabled={disabled} onPress={() => onSelect(diagnosis)} style={{paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: c.primary, backgroundColor: selected ? c.primary : 'transparent'}}>
            <Text style={{color: selected ? c.onPrimary : c.primary}}>{diagnosis === 'BCC' ? 'BCC' : 'No-BCC'}</Text>
          </Pressable>;
        })}
        <Pressable accessibilityRole="button" accessibilityLabel={`Inspeccionar ${image.name}`} onPress={onInspect} style={{padding: 8}}>
          <MaterialIcons name="visibility" size={24} color={c.primary}/>
        </Pressable>
      </View>
    </>}
  </Card>;
}

