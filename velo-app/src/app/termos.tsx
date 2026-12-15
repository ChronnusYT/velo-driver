import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import { Button, Card, Segmented, T, colors } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { PRIVACY_POLICY, TERMS_OF_USE, TERMS_VERSION, type TermsSection } from '@/lib/terms';

type Tab = 'termos' | 'privacidade';

/** Termos de Uso e Política de Privacidade. Com ?aceitar=1, pede o aceite da versão atual. */
export default function Termos() {
  const params = useLocalSearchParams<{ aceitar?: string; aba?: Tab }>();
  const mustAccept = params.aceitar === '1';
  const [tab, setTab] = useState<Tab>(params.aba === 'privacidade' ? 'privacidade' : 'termos');
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    const { error } = await supabase.rpc('accept_terms', { p_version: TERMS_VERSION });
    setBusy(false);
    if (error) return Alert.alert('Não foi possível registrar', errorMessage(error));
    router.replace('/');
  }

  const sections: TermsSection[] = tab === 'termos' ? TERMS_OF_USE : PRIVACY_POLICY;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: mustAccept ? 120 : 40 }}>
        {mustAccept && (
          <Card style={{ borderColor: colors.amber, gap: 6 }}>
            <T v="strong">Atualizamos nossos termos</T>
            <T v="caption">Leia e aceite para continuar usando a VELO.</T>
          </Card>
        )}
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { key: 'termos', label: 'Termos de Uso' },
            { key: 'privacidade', label: 'Privacidade' },
          ]}
        />
        <T v="caption">Versão {TERMS_VERSION} · documento preliminar</T>
        {sections.map((s) => (
          <View key={s.title} style={{ gap: 8 }}>
            <T v="h2">{s.title}</T>
            {s.body.map((p) => (
              <T key={p} v="body" style={{ color: colors.muted, lineHeight: 22 }}>
                {p}
              </T>
            ))}
          </View>
        ))}
      </ScrollView>
      {mustAccept && (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 20, backgroundColor: colors.bg }}>
          <Button title="Li e aceito" icon="checkmark" onPress={accept} loading={busy} />
        </View>
      )}
    </View>
  );
}
