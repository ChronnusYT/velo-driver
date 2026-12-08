import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { Avatar, Badge, Button, Input, Row, T, colors } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import type { DriverSummary } from '@/lib/driver-summary';
import { errorMessage, supabase } from '@/lib/supabase';

const CAT_NAME: Record<string, string> = { carro: 'VELO Carro', premium: 'VELO Premium', moto: 'VELO Moto' };

/** Perfil do motorista: dados da conta e telefone. */
export default function Perfil() {
  const { session, profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const uid = session?.user.id;
  const [s, setS] = useState<DriverSummary | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!uid) return;
    const [{ data: sum }, { data: prof }] = await Promise.all([
      isDriver ? supabase.rpc('my_driver_summary') : Promise.resolve({ data: null }),
      supabase.from('profiles').select('full_name, phone').eq('id', uid).single(),
    ]);
    if (sum) setS(sum as DriverSummary);
    const p = prof as { full_name: string; phone: string | null } | null;
    setName(p?.full_name ?? '');
    setPhone(p?.phone ?? '');
  }, [uid, isDriver]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function save() {
    const digits = phone.replace(/\D/g, '');
    if (name.trim().split(/\s+/).length < 2) return Alert.alert('Informe nome e sobrenome.');
    if (digits.length < 10 || digits.length > 11) return Alert.alert('Telefone inválido', 'Use DDD + número. Ex.: 84 99999-9999');
    setBusy(true);
    const { error } = await supabase.from('profiles').update({ full_name: name.trim(), phone: digits }).eq('id', uid!);
    setBusy(false);
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    Alert.alert('Perfil atualizado');
    load();
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: 8, paddingTop: 8 }}>
          <Avatar name={name} size={84} />
          <T v="h2">{name || 'Motorista'}</T>
          <Row gap={6}>
            {s?.status === 'approved' && <Badge label="Cadastro aprovado" icon="checkmark-circle" tone="brand" />}
            {s?.status === 'pending' && <Badge label="Em análise" tone="warning" />}
            {s?.status === 'blocked' && <Badge label="Bloqueado" tone="danger" />}
          </Row>
          {isDriver && (
            <T v="caption" style={{ textAlign: 'center' }}>
              A foto de perfil é enviada em Documentos › Foto de perfil.
            </T>
          )}
        </View>

        <MenuSection title="DADOS PESSOAIS">
          <View style={{ padding: 14, gap: 12 }}>
            <Input label="Nome completo" value={name} onChangeText={setName} autoCapitalize="words" />
            <Input label="Celular com DDD" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="84 99999-9999" />
            <Button title="Salvar" onPress={save} loading={busy} size="md" />
          </View>
        </MenuSection>

        <MenuSection title="CONTA">
          <MenuRow icon="mail-outline" title="E-mail" subtitle={session?.user.email ?? '—'} last={!isDriver} />
          {isDriver && (
          <>
          <MenuRow
            icon="card-outline"
            title="CNH"
            subtitle={s ? `Final ${s.cnh_last4 || '—'} · ${s.cnh_has_ear ? 'com EAR' : 'sem EAR'}` : '—'}
          />
          <MenuRow
            icon="pricetags-outline"
            title="Categorias que você atende"
            subtitle={(s?.categories ?? ['carro']).map((c) => CAT_NAME[c] ?? c).join(' · ')}
            last
          />
          </>
          )}
        </MenuSection>
        <T v="caption" style={{ fontSize: 12, paddingHorizontal: 4 }}>
          {isDriver ? 'Para mudar e-mail, CNH ou categoria,' : 'Para mudar o e-mail,'} fale com a equipe VELO em Ajuda e suporte. Essas mudanças passam por nova verificação.
        </T>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
