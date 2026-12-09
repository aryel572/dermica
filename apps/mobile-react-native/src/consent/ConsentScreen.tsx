import React, {useEffect, useState} from 'react';
import {BackHandler, Pressable, ScrollView, Text, View} from 'react-native';
import {AppColors} from '../theme/theme';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Body, Button, Screen} from '../components/ui';
import {CONSENT_SECTIONS} from './constancia';

/**
 * Entradas requeridas para mostrar consentimiento y comunicar su aceptación.
 * El error se presenta sin que esta pantalla intente persistirlo o reinterpretarlo.
 */
type Props = {
  c: AppColors;
  onAccept: () => void;
  error: string | null;
};

/**
 * Muestra constancia completa y exige acción afirmativa antes de aceptar.
 * Bloquea el retroceso físico mientras el consentimiento está pendiente,
 * mantiene localmente el check de lectura y solo habilita aceptación si se
 * selecciona; rechazo cierra la app. El listener se elimina al desmontar.
 */
export default function ConsentScreen({c, onAccept, error}: Props) {
  const [read, setRead] = useState(false);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, []);
  return <Screen c={c}>
    <SafeAreaView style={{flex: 1}}><View style={{flex: 1, padding: 20, gap: 12}}>
      <ScrollView style={{flex: 1, borderWidth: 1, borderColor: c.outline, borderRadius: 12, padding: 12}}>
        {CONSENT_SECTIONS.map(section => <View key={section.title} style={{gap: 8, marginBottom: 16}}>
          {section.title && <Text selectable style={{color: c.primary, fontSize: 16, fontWeight: '600'}}>{section.title}</Text>}
          {section.paragraphs.map(paragraph => <Text key={paragraph} selectable style={{color: c.onSurface, fontSize: 14, lineHeight: 21}}>{paragraph}</Text>)}
        </View>)}
      </ScrollView>
      <Pressable accessibilityRole="checkbox" accessibilityState={{checked: read}} onPress={() => setRead(value => !value)} style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
        <View style={{width: 22, height: 22, borderWidth: 2, borderColor: c.primary, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: read ? c.primary : 'transparent'}}>
          {read && <Text style={{color: c.onPrimary}}>✓</Text>}
        </View>
        <Body c={c}>He leído la constancia de autorización</Body>
      </Pressable>
      {error && <Body c={c} style={{color: c.error}}>{error}</Body>}
      <Button c={c} label="Acepto" disabled={!read} onPress={onAccept}/>
      <Button c={c} label="No acepto" outline danger onPress={() => BackHandler.exitApp()}/>
    </View></SafeAreaView>
  </Screen>;
}

