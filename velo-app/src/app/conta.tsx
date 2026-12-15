import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { PassengerConfigGroups } from '@/components/passenger-config-groups';
import { ProfileHeader } from '@/components/profile-header';
import { Badge, Segmented, T, colors } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { coinsLabel } from '@/lib/format';
import { useMyPhoto } from '@/lib/profile-photo';
import { updateSettings, useSettings } from '@/lib/settings';
import { supabase } from '@/lib/supabase';

/**
 * Menu do passageiro: perfil, corridas, pagamento, configuração (grupos
 * retráteis), segurança e ajuda. A forma de pagamento padrão fica direto
 * aqui, sem precisar abrir outra tela.
 */
export default function PassengerMenu() {
  const { session, profile, signOut } = useAuth();
  const settings = useSettings();
  const uid = session?.user.id;
  const { photo, reload: reloadPhoto } = useMyPhoto();
  const [stats, setStats] = useState<{ rides: number; since: string | null; rating: number | null }>({ rides: 0, since: null, rating: null });
  const [cash, setCash] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!uid) return;
    reloadPhoto();
    const [{ count }, { data: p }] = await Promise.all([
      supabase.from('rides').select('id', { count: 'exact', head: true }).eq('passenger_id', uid).eq('status', 'completed'),
      supabase.from('profiles').select('created_at, rating_avg, rating_count').eq('id', uid).single(),
    ]);
    let prof = p as { created_at: string; rating_avg?: number; rating_count?: number } | null;
    if (!prof) {
      // servidor sem o Velo 16 (sem a nota do passageiro)
      const r = await supabase.from('profiles').select('created_at').eq('id', uid).single();
      prof = r.data as { created_at: string } | null;
    }
    setStats({
      rides: count ?? 0,
      since: prof?.created_at ?? null,
      rating: prof?.rating_count ? Number(prof.rating_avg) : null,
    });
    const { data: w, error } = await supabase.rpc('my_velo_cash');
    setCash(error ? null : ((w as { balance_cents: number }).balance_cents ?? 0));
  }, [uid, reloadPhoto]);

  useFocusEffect(
    useCallback(() => {
      const t = setTimeout(load, 0);
      return () => clearTimeout(t);
    }, [load]),
  );

  function logout() {
    Alert.alert('Sair da conta?', 'Você pode entrar de novo quando quiser.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/');
        },
      },
    ]);
  }

  const since = stats.since ? new Date(stats.since).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : '—';

  return (
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}>
      <ProfileHeader
        uid={uid}
        name={profile?.full_name || 'Passageiro VELO'}
        subtitle={session?.user.email}
        photo={photo}
        onPhotoSent={reloadPhoto}
        onPress={() => router.push('/perfil')}
        stats={[
          { value: String(stats.rides), label: 'corridas' },
          { value: stats.rating != null ? `★ ${stats.rating.toFixed(2).replace('.', ',')}` : '★ —', label: 'sua nota' },
          { value: since, label: 'na VELO desde' },
        ]}
      />

      <MenuSection title="Conta">
        <MenuRow icon="person-outline" title="Meu perfil" subtitle="Nome, foto e telefone" onPress={() => router.push('/perfil')} />
        <MenuRow icon="time-outline" title="Minhas corridas" subtitle="Histórico e recibos" onPress={() => router.push('/history')} last />
      </MenuSection>

      <MenuSection title="Pagamento">
        <MenuRow
          icon="logo-bitcoin"
          title="Velo Coin"
          subtitle={
            cash == null ? 'Seus pontos para pagar corridas' : cash < 0 ? 'Você tem uma pendência para regularizar' : `${coinsLabel(cash)} disponíveis`
          }
          right={cash != null && cash < 0 ? <View style={styles.dot} /> : <Badge label="Novo" tone="brand" />}
          onPress={() => router.push('/velocash')}
        />
        <View style={{ padding: 16, gap: 10 }}>
          <T v="strong" style={{ fontSize: 14 }}>
            Forma de pagamento padrão
          </T>
          <Segmented
            options={[
              { key: 'pix', label: 'Pix', icon: 'qr-code-outline' },
              { key: 'cash', label: 'Dinheiro', icon: 'cash-outline' },
            ]}
            value={settings.defaultPayment}
            onChange={(k) => updateSettings({ defaultPayment: k })}
          />
          <T v="caption" style={{ fontSize: 12 }}>
            Já vem marcada ao pedir uma corrida. Dá para trocar na hora.
          </T>
        </View>
      </MenuSection>

      <MenuSection title="Vantagens">
        <MenuRow icon="sparkles-outline" title="Velo Benefícios" subtitle="Novidades para quem viaja, em breve" onPress={() => router.push('/beneficios')} last />
      </MenuSection>

      <View style={{ gap: 8 }}>
        <T v="overline" style={{ paddingHorizontal: 6 }}>
          CONFIGURAÇÃO
        </T>
        <View style={{ gap: 12 }}>
          <PassengerConfigGroups />
        </View>
      </View>

      <MenuSection title="Ajuda e segurança">
        <MenuRow icon="shield-half-outline" title="Central de segurança" subtitle="SOS, emergência e dicas" onPress={() => router.push('/seguranca')} />
        <MenuRow icon="chatbubbles-outline" title="Fale com a VELO" subtitle="Atendimento por pessoas, não robô" onPress={() => router.push('/suporte')} />
        <MenuRow icon="bulb-outline" title="Sugerir melhoria" subtitle="Sua ideia vai direto para a equipe" onPress={() => router.push('/sugestao')} />
        <MenuRow icon="help-buoy-outline" title="Dúvidas frequentes" onPress={() => router.push({ pathname: '/seguranca', params: { aba: 'ajuda' } })} />
        <MenuRow icon="document-lock-outline" title="Termos e privacidade" onPress={() => router.push('/termos')} last />
      </MenuSection>

      <MenuSection>
        <MenuRow icon="log-out-outline" title="Sair da conta" danger onPress={logout} last />
      </MenuSection>

      <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
        VELO · versão {Constants.expoConfig?.version ?? '1.0.0'}
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
});
