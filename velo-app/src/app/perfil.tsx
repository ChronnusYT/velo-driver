import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { Avatar, Badge, Button, Icon, Input, Row, Segmented, T, colors, fonts } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatCnpj, isValidCnpj, onlyDigits, type PersonType } from '@/lib/cnpj';
import type { DriverSummary } from '@/lib/driver-summary';
import { maskEmail, maskPhone } from '@/lib/format';
import { useMyPhoto } from '@/lib/profile-photo';
import { errorMessage, settle, supabase } from '@/lib/supabase';

const CAT_NAME: Record<string, string> = {
  carro: 'VELO Carro',
  premium: 'VELO Premium',
  moto: 'VELO Moto',
  conforto: 'VELO Conforto',
  xl: 'VELO XL',
  pet: 'VELO Pet',
  entrega_moto: 'VELO Entrega Moto',
  entrega_carro: 'VELO Entrega Carro',
};

/**
 * Perfil (motorista e passageiro): dados da conta, telefone e, no motorista, Pessoa Física ou MEI.
 * Pacote 40: mais compacto, mostra a foto aprovada e esconde e-mail e celular
 * (aparecem mascarados; "Mostrar" revela e "Editar" abre os campos).
 */
export default function Perfil() {
  const { session, profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const uid = session?.user.id;
  const [s, setS] = useState<DriverSummary | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  // motorista: Pessoa Física ou MEI (Velo 37)
  const [ptype, setPtype] = useState<PersonType>('pf');
  const [cnpj, setCnpj] = useState('');
  const [bizName, setBizName] = useState('');
  const [bizBusy, setBizBusy] = useState(false);
  const [savedType, setSavedType] = useState<PersonType>('pf');
  // Pacote 62 (B2a): tipo já confirmado no servidor? Quem já era PF e nunca
  // confirmou não tinha botão (só aparecia ao trocar de tipo ou para MEI).
  const [bizConfirmed, setBizConfirmed] = useState(true);
  const [editing, setEditing] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [saved, setSaved] = useState({ name: '', phone: '' });
  const { photo } = useMyPhoto();

  const load = useCallback(async () => {
    if (!uid) return;
    const [{ data: sum }, { data: prof }] = await Promise.all([
      isDriver ? supabase.rpc('my_driver_summary') : Promise.resolve({ data: null }),
      supabase.from('profiles').select('full_name, phone').eq('id', uid).single(),
    ]);
    if (sum) setS(sum as DriverSummary);
    if (isDriver) {
      const { data: b } = await supabase.rpc('my_driver_business');
      const biz = b as { person_type?: PersonType; cnpj?: string | null; business_name?: string | null; chosen?: boolean } | null;
      setBizConfirmed(biz?.chosen !== false);
      if (biz?.person_type) {
        setPtype(biz.person_type);
        setSavedType(biz.person_type);
        setCnpj(biz.cnpj ? formatCnpj(biz.cnpj) : '');
        setBizName(biz.business_name ?? '');
      }
    }
    const p = prof as { full_name: string; phone: string | null } | null;
    setName(p?.full_name ?? '');
    setPhone(p?.phone ?? '');
    setSaved({ name: p?.full_name ?? '', phone: p?.phone ?? '' });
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
    const { error } = await settle(supabase.from('profiles').update({ full_name: name.trim(), phone: digits }).eq('id', uid!));
    setBusy(false);
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    setEditing(false);
    setReveal(false);
    Alert.alert('Perfil atualizado');
    load();
  }

  async function saveBusiness() {
    if (ptype === 'mei') {
      if (!isValidCnpj(cnpj)) return Alert.alert('CNPJ inválido', 'Confira os 14 números do CNPJ do seu MEI.');
      if (bizName.trim().length < 3) return Alert.alert('Informe o nome da empresa (razão social do MEI).');
    }
    setBizBusy(true);
    let error: unknown = null;
    try {
      ({ error } = await supabase.rpc('set_driver_business', {
        p_type: ptype,
        p_cnpj: ptype === 'mei' ? onlyDigits(cnpj) : null,
        p_name: ptype === 'mei' ? bizName.trim() : null,
      }));
    } catch (e) {
      error = e;
    } finally {
      setBizBusy(false);
    }
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    setSavedType(ptype);
    setBizConfirmed(true);
    Alert.alert('Tipo de cadastro salvo', ptype === 'mei' ? 'Você agora é parceiro VELO como MEI.' : 'Você agora é parceiro VELO como Pessoa Física.');
  }

  const email = session?.user.email ?? '';

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <Row gap={14} style={{ alignItems: 'center' }}>
          {photo.url ? (
            <Image
              source={{ uri: photo.url }}
              style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: colors.brand }}
              contentFit="cover"
              accessibilityLabel="Sua foto de perfil"
            />
          ) : (
            <Avatar name={saved.name} size={64} />
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <T v="h2" numberOfLines={1}>
              {saved.name || (isDriver ? 'Motorista' : 'Passageiro')}
            </T>
            <Row gap={6}>
              {s?.status === 'approved' && <Badge label="Cadastro aprovado" icon="checkmark-circle" tone="brand" />}
              {s?.status === 'pending' && <Badge label="Em análise" tone="warning" />}
              {s?.status === 'blocked' && <Badge label="Bloqueado" tone="danger" />}
              {photo.status === 'pending' && <Badge label="Foto em análise" tone="info" />}
            </Row>
          </View>
        </Row>
        <T v="caption" style={{ fontSize: 12, marginTop: -6 }}>
          A foto se troca pela câmera no topo do Menu e só aparece depois que a equipe VELO aprova.
        </T>

        <MenuSection title="Dados pessoais">
          {editing ? (
            <View style={{ padding: 14, gap: 12 }}>
              <Input label="Nome completo" value={name} onChangeText={setName} autoCapitalize="words" />
              <Input label="Celular com DDD" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="84 99999-9999" />
              <Row gap={10}>
                <Button
                  title="Cancelar"
                  variant="ghost"
                  size="md"
                  style={{ flex: 1 }}
                  onPress={() => {
                    setName(saved.name);
                    setPhone(saved.phone);
                    setEditing(false);
                  }}
                />
                <Button title="Salvar" onPress={save} loading={busy} size="md" style={{ flex: 1 }} />
              </Row>
            </View>
          ) : (
            <>
              <MenuRow icon="person-outline" title="Nome" subtitle={saved.name || '—'} />
              <MenuRow icon="call-outline" title="Celular" subtitle={(reveal ? saved.phone : maskPhone(saved.phone)) || 'Não informado'} />
              <MenuRow icon="mail-outline" title="E-mail" subtitle={(reveal ? email : maskEmail(email)) || '—'} />
              <Row gap={0} style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
                <Pressable
                  onPress={() => setReveal((r) => !r)}
                  accessibilityRole="button"
                  style={({ pressed }) => ({ flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', minHeight: 46, opacity: pressed ? 0.6 : 1 })}>
                  <Icon name={reveal ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.text} />
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>{reveal ? 'Esconder' : 'Mostrar'}</T>
                </Pressable>
                <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: colors.border }} />
                <Pressable
                  onPress={() => setEditing(true)}
                  accessibilityRole="button"
                  style={({ pressed }) => ({ flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', minHeight: 46, opacity: pressed ? 0.6 : 1 })}>
                  <Icon name="create-outline" size={18} color={colors.text} />
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>Editar</T>
                </Pressable>
              </Row>
            </>
          )}
        </MenuSection>

        {isDriver && (
          <MenuSection title="Tipo de cadastro" footer="Pessoa Física roda só com o CPF. MEI recebe no CNPJ do seu microempreendedor.">
            <View style={{ padding: 14, gap: 12 }}>
              <Segmented<PersonType>
                value={ptype}
                onChange={setPtype}
                options={[
                  { key: 'pf', label: 'Pessoa Física', icon: 'person-outline' },
                  { key: 'mei', label: 'MEI', icon: 'briefcase-outline' },
                ]}
              />
              {ptype === 'mei' && (
                <>
                  <Input
                    label="CNPJ do MEI"
                    value={cnpj}
                    onChangeText={(v) => setCnpj(formatCnpj(v))}
                    keyboardType="number-pad"
                    placeholder="00.000.000/0000-00"
                  />
                  <Input label="Nome da empresa (razão social)" value={bizName} onChangeText={setBizName} autoCapitalize="words" />
                </>
              )}
              {!bizConfirmed && (
                <T v="caption" style={{ fontSize: 13 }}>
                  Confirme como você dirige para concluir o cadastro.
                </T>
              )}
              {(ptype !== savedType || ptype === 'mei' || !bizConfirmed) && (
                <Button
                  title={!bizConfirmed && ptype === savedType ? (ptype === 'pf' ? 'Confirmar Pessoa Física' : 'Confirmar MEI') : 'Salvar tipo de cadastro'}
                  onPress={saveBusiness}
                  loading={bizBusy}
                  size="md"
                />
              )}
            </View>
          </MenuSection>
        )}

        {isDriver && (
          <MenuSection
            title="Habilitação e categorias"
            footer="Para mudar a CNH ou as categorias, fale com a VELO em Configuração › Fale com a VELO. A mudança passa por nova verificação.">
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
          </MenuSection>
        )}
        {!editing && (
          <T v="caption" style={{ fontSize: 12, paddingHorizontal: 4 }}>
            O e-mail é o seu login: para trocar, fale com a VELO em Configuração › Fale com a VELO.
          </T>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
