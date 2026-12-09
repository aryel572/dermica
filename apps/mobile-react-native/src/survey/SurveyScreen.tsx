import React, {useEffect, useState} from 'react';
import {BackHandler, Pressable, ScrollView, Text, TextInput, View} from 'react-native';
import {AppColors} from '../theme/theme';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Body, Button, Heading, Screen} from '../components/ui';
import {getPendingSurvey, buildSurveyPayload, SurveyPayload, SurveyScores, SurveyTrigger, submitSurvey, validateSurvey} from '../data/survey';

const QUESTIONS = [
  'Me gustaría usar esta herramienta frecuentemente.',
  'Considero que esta herramienta es innecesariamente compleja.',
  'Considero que la herramienta es fácil de usar.',
  'Considero necesario el apoyo de personal experto para poder utilizar esta herramienta.',
  'Considero que las funciones de la herramienta están bien integradas.',
  'Considero que la herramienta presenta muchas contradicciones.',
  'Imagino que la mayoría de las personas aprenderían a usar esta herramienta rápidamente.',
  'Considero que el uso de esta herramienta es tedioso.',
  'Me sentí muy confiado al usar la herramienta.',
  'Necesité saber bastantes cosas antes de poder empezar a usar esta herramienta.',
];

/**
 * Dependencias de presentación y finalización de la encuesta.
 * triggerType identifica el origen del formulario y onComplete devuelve el
 * control de navegación al componente anfitrión.
 */
type Props = {c: AppColors; triggerType: SurveyTrigger; onComplete: () => void};

/**
 * Renderiza el formulario SUS, restaura respuestas pendientes y envía al Worker.
 * Bloquea retroceso físico durante el flujo, recupera la cola local al montarse
 * y conserva sus campos para reintento. Delega validación a helpers; el fallo se
 * muestra y un envío correcto llama a onComplete. El listener se retira al salir.
 */
export default function SurveyScreen({c, triggerType, onComplete}: Props) {
  const [name, setName] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [scores, setScores] = useState<Array<number | null>>(Array(10).fill(null));
  const [error, setError] = useState('');
  const [pending, setPending] = useState<SurveyPayload | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    void getPendingSurvey().then(value => {
      if (value) {
        setPending(value);
        setName(value.name || '');
        setAnonymous(value.anonymous);
        setScores(value.scores);
      }
    });
    return () => subscription.remove();
  }, []);

  const validationError = pending ? null : validateSurvey(name, anonymous, scores as number[]);
  /**
   * Envía la respuesta pendiente o construye un payload validado con los campos actuales.
   * Indica envío, comunica errores y vuelve a consultar la cola local tras fallo;
   * finally restablece el indicador aunque cualquier operación falle.
   */
  const send = async () => {
    const payload = pending || buildSurveyPayload(name, anonymous, scores as SurveyScores, triggerType);
    setSending(true);
    setError('');
    try {
      await submitSurvey(payload);
      onComplete();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo enviar la encuesta.');
      const saved = await getPendingSurvey();
      if (saved) setPending(saved);
    } finally {
      setSending(false);
    }
  };

  return <Screen c={c}><SafeAreaView style={{flex: 1}}><ScrollView contentContainerStyle={{padding: 20, gap: 14}}>
    <Heading c={c} small>Cuestionario de usabilidad (SUS)</Heading>
    <Body c={c}>Escala: 1 = Totalmente en desacuerdo · 5 = Totalmente de acuerdo</Body>
    <TextInput
      value={name}
      onChangeText={setName}
      editable={!anonymous && !pending && !sending}
      placeholder="Nombre"
      placeholderTextColor={c.variant}
      accessibilityLabel="Nombre"
      style={{borderWidth: 1, borderColor: c.outline, borderRadius: 8, padding: 12, color: c.onSurface, backgroundColor: c.card}}
    />
    <Pressable accessibilityRole="checkbox" accessibilityState={{checked: anonymous}} disabled={!!pending || sending} onPress={() => {setAnonymous(value => !value); setName('');}} style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
      <View style={{width: 22, height: 22, borderWidth: 2, borderColor: c.primary, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: anonymous ? c.primary : 'transparent'}}>
        {anonymous && <Text style={{color: c.onPrimary}}>✓</Text>}
      </View>
      <Body c={c}>Registrarme como anónimo</Body>
    </Pressable>
    {QUESTIONS.map((question, index) => (
      <View key={question} style={{gap: 8}}>
        <Body c={c}>{index + 1}. {question}</Body>
        <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
          {[1, 2, 3, 4, 5].map(score => {
            const selected = scores[index] === score;
            return <Pressable
              key={score}
              accessibilityRole="radio"
              accessibilityState={{checked: selected}}
              accessibilityLabel={`${score}`}
              disabled={!!pending || sending}
              onPress={() => setScores(current => current.map((value, position) => position === index ? score : value))}
              style={{width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: c.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? c.primary : c.card}}
            ><Text style={{color: selected ? c.onPrimary : c.onSurface}}>{score}</Text></Pressable>;
          })}
        </View>
      </View>
    ))}
    {pending && <Body c={c}>Hay una respuesta guardada pendiente de envío.</Body>}
    {!!error && <Body c={c} style={{color: c.error}}>{error}</Body>}
    <Button c={c} label={sending ? 'Enviando…' : pending ? 'Reintentar' : 'Enviar'} disabled={sending || (!pending && !!validationError)} onPress={() => void send()}/>
  </ScrollView></SafeAreaView></Screen>;
}

