import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { Avatar, Badge, Icon, Plate, Row, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { stopBackgroundLocation } from '@/lib/background-location';
import { docsNeedingAction, type DriverSummary } from '@/lib/driver-summary';
import { levelInfo } from '@/lib/levels';
import { useSettings } from '@/lib/settings';
import { errorMessage, supabase } from '@/lib/supabase';

const CAT_NAME: Record<string, string> = { carro: 'Carro', premium: 'Premium', moto: 'Moto' };
const MAP_NAME = { velo: 'VELO claro', noite: 'Noite', padrao: 'Google', satelite: 'Satélite' } as const;

/** Menu do motorista: conta, veículo, documentos, dinheiro, configurações e ajuda. */
export default function DriverMenu() {
  const { signOut } = useAuth();
  const settings = useSettings();
  const [s, setS] = useState<DriverSummary | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('my_driver_summary');
    setLoading(false);
    // sem o SQL Velo 12 a função não existe: o menu funciona, só sem os números
    setMissing(Boolean(error));
    if (!error) setS(data as DriverSummary);
  }, []);

  useFocusEffect(
    useCallback(() => {
      const t = setTimeout(load, 0);
      return () => clearTimeout(t);
    }, [load]),
  );

  function logout() {
    Alert.alert('Sair da conta?', 'Você fica offline e para de receber corridas.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: async () => {
          try {
            await stopBackgroundLocation();
            await supabase.rpc('set_driver_online', { p_online: false });
          } catch (e) {
            console.log('offline ao sair', errorMessage(e));
          }
          await signOut();
          router.replace('/');
        },
      },
    ]);
  }

  const lv = s?.level ? levelInfo[s.level.level] : null;
  const pendingDocs = docsNeedingAction(s);
  const req = s?.vehicle_request?.status === 'pending' ? s.vehicle_request : null;
  const since = s ? new Date(s.member_since).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : '';

  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      {/* cabeçalho do motorista */}
      <Pressable style={styles.head} onPress={() => router.push('/perfil')} accessibilityRole="button" accessibilityLabel="Abrir meu perfil">
        <Row gap={14}>
          <Avatar name={s?.name} size={64} />
          <View style={{ flex: 1, gap: 4 }}>
            <T v="h2" numberOfLines={1}>
              {s?.name || 'Motorista VELO'}
            </T>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              <Row gap={3}>
                <Icon name="star" size={14} color={colors.cta} />
                <T v="strong" style={{ fontSize: 14 }}>
                  {s ? Number(s.rating).toFixed(2).replace('.', ',') : '—'}
                </T>
              </Row>
              {lv && <Badge label={lv.label} icon={lv.icon} tone="neutral" />}
              {s?.status === 'approved' && <Badge label="Verificado" icon="checkmark-circle" tone="brand" />}
            </Row>
          </View>
          <Icon name="chevron-forward" size={20} color="#9AA3AF" />
        </Row>
        <View style={styles.stats}>
          <Stat value={s ? String(s.rides_total) : '—'} label="corridas" />
          <View style={styles.statSep} />
          <Stat value={s?.completion_30d != null ? `${s.completion_30d}%` : '—'} label="conclusão 30 dias" />
          <View style={styles.statSep} />
          <Stat value={since || '—'} label="na VELO desde" />
        </View>
      </Pressable>

      {missing && (
        <View style={styles.warn}>
          <Icon name="information-circle-outline" size={20} color={colors.warning} />
          <T v="caption" style={{ flex: 1 }}>
            Rode o SQL &quot;Velo 12 - Menu do motorista&quot; no Supabase para ver seus números, documentos e veículo aqui.
          </T>
        </View>
      )}

      <MenuSection title="CONTA">
        <MenuRow icon="person-outline" title="Meu perfil" subtitle={s?.phone ? `Telefone ${s.phone}` : 'Nome, telefone e CNH'} onPress={() => router.push('/perfil')} />
        <MenuRow
          icon="car-sport-outline"
          title="Veículo"
          subtitle={
            s?.vehicle
              ? `${s.vehicle.model} ${s.vehicle.color} · ${(s.categories ?? ['carro']).map((c) => CAT_NAME[c] ?? c).join(', ')}`
              : 'Cadastrar ou trocar veículo'
          }
          right={req ? <Badge label="Troca em análise" tone="info" /> : s?.vehicle ? <Plate plate={s.vehicle.plate} /> : undefined}
          onPress={() => router.push('/veiculo')}
        />
        <MenuRow
          icon="folder-open-outline"
          title="Documentos"
          subtitle={pendingDocs ? `${pendingDocs} documento${pendingDocs > 1 ? 's' : ''} precisa${pendingDocs > 1 ? 'm' : ''} de atenção` : 'Tudo em dia'}
          right={pendingDocs ? <View style={styles.dot} /> : <Icon name="checkmark-circle" size={20} color={colors.brand} />}
          onPress={() => router.push('/documentos')}
          last
        />
      </MenuSection>

      <MenuSection title="DINHEIRO">
        <MenuRow icon="wallet-outline" title="Ganhos e acerto semanal" subtitle="Hoje, semana e Giro-Back" onPress={() => router.push('/ganhos')} />
        <MenuRow icon="receipt-outline" title="Acerto com a VELO" subtitle="Quanto falta acertar e Pix para pagar" onPress={() => router.push('/acerto')} />
        <MenuRow icon="options-outline" title="Preferências de chamadas" subtitle="Tipos de corrida, dinheiro e meu destino" onPress={() => router.push('/preferencias-chamadas')} />
        <MenuRow icon="qr-code-outline" title="Chave Pix para receber" subtitle="Corridas em Pix caem direto na sua conta" onPress={() => router.push('/pix')} />
        <MenuRow icon="construct-outline" title="Velo Carry" subtitle="Pneus, óleo e peças parcelados no acerto" onPress={() => router.push('/carry')} />
        <MenuRow icon="gift-outline" title="Velo Benefícios" subtitle="Em construção" onPress={() => router.push('/beneficios')} />
        <MenuRow icon="time-outline" title="Minhas corridas" onPress={() => router.push('/history')} last />
      </MenuSection>

      <MenuSection title="APLICATIVO">
        <MenuRow
          icon="settings-outline"
          title="Configurações"
          subtitle={`Voz ${settings.voice ? 'ligada' : 'desligada'} · Mapa ${MAP_NAME[settings.mapType]} · ${settings.navApp === 'waze' ? 'Waze' : 'Google Maps'}`}
          onPress={() => router.push('/config')}
          last
        />
      </MenuSection>

      <MenuSection title="SEGURANÇA E AJUDA">
        <MenuRow icon="shield-half-outline" title="Central de segurança" subtitle="Botão SOS, números de emergência e dicas" onPress={() => router.push('/seguranca')} />
        <MenuRow icon="chatbubbles-outline" title="Fale com a VELO" subtitle="Atendimento por pessoas da equipe, não robô" onPress={() => router.push('/suporte')} />
        <MenuRow icon="bulb-outline" title="Sugerir melhoria" subtitle="Sua ideia chega direto na equipe VELO" onPress={() => router.push('/sugestao')} />
        <MenuRow icon="help-buoy-outline" title="Dúvidas frequentes" onPress={() => router.push({ pathname: '/seguranca', params: { aba: 'ajuda' } })} />
        <MenuRow icon="document-lock-outline" title="Termos e privacidade" onPress={() => router.push('/termos')} last />
      </MenuSection>

      <MenuSection>
        <MenuRow icon="log-out-outline" title="Sair" danger onPress={logout} last />
      </MenuSection>

      <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
        VELO Driver · versão {Constants.expoConfig?.version ?? '1.0.0'}
      </T>
    </ScrollView>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <T style={{ fontFamily: fonts.display, fontSize: 18, color: colors.text }}>{value}</T>
      <T v="caption" style={{ fontSize: 11, textAlign: 'center' }}>
        {label}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 16 },
  stats: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.md, paddingVertical: 12 },
  statSep: { width: 1, height: 28, backgroundColor: colors.border },
  warn: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: '#FFF1DB',
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
});
