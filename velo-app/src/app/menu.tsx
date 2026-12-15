import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { ProfileHeader } from '@/components/profile-header';
import { Badge, Icon, Plate, T, colors, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { docsNeedingAction, type DriverSummary } from '@/lib/driver-summary';
import { levelInfo } from '@/lib/levels';
import { useMyPhoto } from '@/lib/profile-photo';
import { supabase } from '@/lib/supabase';

const CAT_NAME: Record<string, string> = {
  carro: 'Carro',
  premium: 'Premium',
  moto: 'Moto',
  conforto: 'Conforto',
  xl: 'XL',
  pet: 'Pet',
  entrega_moto: 'Entrega moto',
  entrega_carro: 'Entrega carro',
};

/** Menu do motorista: conta, veículo, documentos, dinheiro, configurações e ajuda. */
export default function DriverMenu() {
  const { session } = useAuth();
  const { photo, reload: reloadPhoto } = useMyPhoto();
  const [s, setS] = useState<DriverSummary | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    reloadPhoto();
    const { data, error } = await supabase.rpc('my_driver_summary');
    setLoading(false);
    // sem o SQL Velo 12 a função não existe: o menu funciona, só sem os números
    setMissing(Boolean(error));
    if (!error) setS(data as DriverSummary);
  }, [reloadPhoto]);

  useFocusEffect(
    useCallback(() => {
      const t = setTimeout(load, 0);
      return () => clearTimeout(t);
    }, [load]),
  );

  const lv = s?.level ? levelInfo[s.level.level] : null;
  const pendingDocs = docsNeedingAction(s);
  const req = s?.vehicle_request?.status === 'pending' ? s.vehicle_request : null;
  const since = s ? new Date(s.member_since).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : '';

  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <ProfileHeader
        uid={session?.user.id}
        name={s?.name || 'Motorista VELO'}
        subtitle={s?.vehicle ? `${s.vehicle.model} · ${s.vehicle.plate}` : 'Cadastre seu veículo'}
        photo={photo}
        onPhotoSent={reloadPhoto}
        onPress={() => router.push('/perfil')}
        badges={
          <>
            <Badge label={s ? `★ ${Number(s.rating).toFixed(2).replace('.', ',')}` : '★ —'} tone="neutral" />
            {lv && <Badge label={lv.label} icon={lv.icon} tone="neutral" />}
            {s?.status === 'approved' && <Badge label="Verificado" icon="checkmark-circle" tone="brand" />}
          </>
        }
        stats={[
          { value: s ? String(s.rides_total) : '—', label: 'corridas' },
          { value: s?.completion_30d != null ? `${s.completion_30d}%` : '—', label: 'concluídas (30 dias)' },
          { value: since || '—', label: 'na VELO desde' },
        ]}
      />

      {missing && (
        <View style={styles.warn}>
          <Icon name="information-circle-outline" size={20} color={colors.warning} />
          <T v="caption" style={{ flex: 1 }}>
            Não foi possível carregar seus números agora. Puxe a tela para baixo para tentar de novo.
          </T>
        </View>
      )}

      {/* Pacote 40: cada opção aparece uma vez só. Perfil, Ajuda e Sair ficam
          na Configuração; Preferências de chamadas, no painel do mapa e na Configuração. */}
      <MenuSection title="Seu carro">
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
          subtitle={pendingDocs ? `${pendingDocs} documento${pendingDocs > 1 ? 's' : ''} para resolver` : 'Tudo em dia'}
          right={pendingDocs ? <View style={styles.dot} /> : <Icon name="checkmark-circle" size={20} color={colors.brand} />}
          onPress={() => router.push('/documentos')}
          last
        />
      </MenuSection>

      <MenuSection title="Ganhos">
        <MenuRow icon="wallet-outline" title="Ganhos" subtitle="Hoje, semana e acerto semanal" onPress={() => router.push('/ganhos')} />
        <MenuRow
          icon="trending-up-outline"
          title="Planejamento de Ganhos"
          subtitle="Sua meta por dia, semana e mês"
          right={<Badge label="Novo" tone="brand" />}
          onPress={() => router.push('/planejamento')}
        />
        <MenuRow icon="receipt-outline" title="Acerto com a VELO" subtitle="Quanto falta acertar e Pix" onPress={() => router.push('/acerto')} />
        <MenuRow icon="qr-code-outline" title="Chave Pix" subtitle="Onde você recebe as corridas em Pix" onPress={() => router.push('/pix')} last />
      </MenuSection>

      <MenuSection title="No dia a dia">
        <MenuRow icon="time-outline" title="Minhas corridas" subtitle="Histórico e valores" onPress={() => router.push('/history')} />
        <MenuRow
          icon="build-outline"
          title="Lembretes de manutenção"
          subtitle="Óleo, pneus e revisão, uma vez por dia"
          onPress={() => router.push('/manutencao')}
        />
        <MenuRow icon="construct-outline" title="Velo Carry" subtitle="Peças e serviços parcelados no acerto" onPress={() => router.push('/carry')} />
        <MenuRow icon="gift-outline" title="Velo Benefícios" subtitle="Vantagens para motoristas parceiros" onPress={() => router.push('/beneficios')} last />
      </MenuSection>

      <MenuSection>
        <MenuRow
          icon="settings-outline"
          title="Configuração"
          subtitle="Conta, voz e mapa, ajuda e segurança"
          onPress={() => router.push('/config')}
          last
        />
      </MenuSection>

      <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
        VELO Driver · versão {Constants.expoConfig?.version ?? '1.0.0'}
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  warn: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.warningBg,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
});
