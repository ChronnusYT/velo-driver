import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { PassengerConfigGroups } from '@/components/passenger-config-groups';
import { Avatar, Icon, Row, Segmented, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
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
  const [stats, setStats] = useState<{ rides: number; since: string | null; rating: number | null }>({ rides: 0, since: null, rating: null });
  const [cash, setCash] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!uid) return;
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
  }, [uid]);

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
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40 }}>
      <Pressable style={styles.head} onPress={() => router.push('/perfil')} accessibilityRole="button" accessibilityLabel="Abrir meu perfil">
        <Row gap={14}>
          <Avatar name={profile?.full_name} size={64} />
          <View style={{ flex: 1, gap: 2 }}>
            <T v="h2" numberOfLines={1}>
              {profile?.full_name || 'Passageiro VELO'}
            </T>
            <T v="caption" numberOfLines={1}>
              {session?.user.email}
            </T>
          </View>
          <Icon name="chevron-forward" size={20} color="#9AA3AF" />
        </Row>
        <View style={styles.stats}>
          <View style={styles.stat}>
            <T style={styles.statValue}>{stats.rides}</T>
            <T v="caption" style={{ fontSize: 11 }}>
              corridas
            </T>
          </View>
          <View style={styles.statSep} />
          <View style={styles.stat}>
            <T style={styles.statValue}>{stats.rating != null ? `★ ${stats.rating.toFixed(2).replace('.', ',')}` : '★ —'}</T>
            <T v="caption" style={{ fontSize: 11 }}>
              sua nota
            </T>
          </View>
          <View style={styles.statSep} />
          <View style={styles.stat}>
            <T style={styles.statValue}>{since}</T>
            <T v="caption" style={{ fontSize: 11 }}>
              na VELO desde
            </T>
          </View>
        </View>
      </Pressable>

      <MenuSection title="CONTA">
        <MenuRow icon="person-outline" title="Meu perfil" subtitle="Nome e telefone" onPress={() => router.push('/perfil')} />
        <MenuRow icon="time-outline" title="Minhas corridas" subtitle="Histórico e recibos" onPress={() => router.push('/history')} last />
      </MenuSection>

      <MenuSection title="PAGAMENTO">
        <MenuRow
          icon="gift-outline"
          title="Velo Cash"
          subtitle={cash == null ? 'Saldo e extrato' : cash < 0 ? `Pendência de ${money(-cash)}` : `Saldo ${money(cash)}`}
          right={cash != null && cash < 0 ? <View style={styles.dot} /> : undefined}
          onPress={() => router.push('/velocash')}
        />
        <MenuRow icon="sparkles-outline" title="Velo Benefícios" subtitle="Em construção" onPress={() => router.push('/beneficios')} />
        <View style={{ padding: 12, gap: 8 }}>
          <T v="caption">Forma de pagamento padrão</T>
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

      <View style={{ gap: 6 }}>
        <T v="overline" style={{ paddingHorizontal: 4 }}>
          CONFIGURAÇÃO
        </T>
        <View style={{ gap: 16 }}>
          <PassengerConfigGroups />
        </View>
      </View>

      <MenuSection title="SEGURANÇA E AJUDA">
        <MenuRow icon="shield-half-outline" title="Central de segurança" subtitle="SOS, emergência e dicas" onPress={() => router.push('/seguranca')} />
        <MenuRow icon="chatbubbles-outline" title="Fale com a VELO" subtitle="Atendimento por pessoas da equipe, não robô" onPress={() => router.push('/suporte')} />
        <MenuRow icon="bulb-outline" title="Sugerir melhoria" subtitle="Sua ideia chega direto na equipe VELO" onPress={() => router.push('/sugestao')} />
        <MenuRow icon="help-buoy-outline" title="Dúvidas frequentes" onPress={() => router.push({ pathname: '/seguranca', params: { aba: 'ajuda' } })} />
        <MenuRow icon="document-lock-outline" title="Termos e privacidade" onPress={() => router.push('/termos')} last />
      </MenuSection>

      <MenuSection>
        <MenuRow icon="log-out-outline" title="Sair" danger onPress={logout} last />
      </MenuSection>

      <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
        VELO · versão {Constants.expoConfig?.version ?? '1.0.0'}
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 16 },
  stats: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.md, paddingVertical: 12 },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: fonts.display, fontSize: 18, color: colors.text },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  statSep: { width: 1, height: 28, backgroundColor: colors.border },
});
