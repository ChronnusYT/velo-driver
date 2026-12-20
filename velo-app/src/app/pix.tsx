import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, View } from 'react-native';

import { Button, Icon, Input, Row, Segmented, T, colors } from '@/components/ui';
import { pixTypeLabel, type PixKeyType } from '@/lib/pix';
import { errorMessage, settle, supabase } from '@/lib/supabase';

const TYPES: PixKeyType[] = ['celular', 'cpf', 'email', 'aleatoria'];
const PLACEHOLDER: Record<PixKeyType, string> = {
  celular: '84999990000',
  cpf: '000.000.000-00',
  email: 'voce@email.com',
  aleatoria: 'copie do app do seu banco',
};

/** Motorista cadastra a chave Pix onde recebe as corridas pagas em Pix. */
export default function PixScreen() {
  const [type, setType] = useState<PixKeyType>('celular');
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_pix_key');
    if (error) return Alert.alert('Chave Pix', 'A chave Pix não está disponível agora. Confira a internet e tente de novo; se continuar, fale com a VELO.');
    const d = data as { type: PixKeyType | null; key: string | null; name: string | null } | null;
    if (d?.key && d.type) {
      setType(d.type);
      setKey(d.key);
      setName(d.name ?? '');
      setSaved(d.key);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function save() {
    setBusy(true);
    const { error } = await settle(supabase.rpc('set_pix_key', { p_type: type, p_key: key, p_name: name }));
    setBusy(false);
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    Alert.alert('Chave Pix salva', 'Nas corridas em Pix, o passageiro paga direto nesta chave.');
    load();
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        <Row gap={12} style={{ backgroundColor: colors.bg, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: colors.border }}>
          <Icon name="qr-code-outline" size={26} color={colors.brand} />
          <T v="caption" style={{ flex: 1 }}>
            {saved
              ? `Recebendo em: ${saved}. O passageiro vê esta chave só durante uma corrida em Pix com você.`
              : 'Cadastre a chave onde você quer receber as corridas em Pix. O passageiro paga direto para você, sem taxa.'}
          </T>
        </Row>
        <View style={{ gap: 8 }}>
          <T v="strong">Tipo de chave</T>
          <Segmented
            options={TYPES.map((t) => ({ key: t, label: pixTypeLabel[t] }))}
            value={type}
            onChange={(k) => {
              setType(k as PixKeyType);
              if (saved == null) setKey('');
            }}
          />
        </View>
        <Input
          label="Chave Pix"
          icon="key-outline"
          value={key}
          onChangeText={setKey}
          placeholder={PLACEHOLDER[type]}
          autoCapitalize="none"
          keyboardType={type === 'cpf' || type === 'celular' ? 'number-pad' : type === 'email' ? 'email-address' : 'default'}
        />
        <Input label="Nome do titular da conta" icon="person-outline" value={name} onChangeText={setName} placeholder="Como aparece no banco" />
        <Button title={saved ? 'Atualizar chave Pix' : 'Salvar chave Pix'} icon="checkmark" loading={busy} onPress={save} />
        <T v="caption" style={{ fontSize: 12, textAlign: 'center' }}>
          A VELO nunca pede senha do banco. A chave só serve para receber.
        </T>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
