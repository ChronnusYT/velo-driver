import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { ProfileHeader } from '@/components/profile-header';
import { Badge, Segmented, T, colors } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { coinsLabel, maskEmail } from '@/lib/format';
import { useMyPhoto } from '@/lib/profile-photo';
import { updateSettings, useSettings } from '@/lib/settings';
import { supabase } from '@/lib/supabase';

/**
 * Menu do passageiro: perfil, corridas, pagamento, configuração (grupos
 * retráteis), segurança e ajuda. A forma de pagamento padrão fica direto
 * aqui, sem precisar abrir outra tela.
 */
export default function PassengerMenu() {
  const { session, profile } = useAuth();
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

  const since = stats.since ? new Date(stats.since).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : '—';

  return (
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
      <ProfileHeader
        uid={uid}
        name={profile?.full_name || 'Passageiro VELO'}
        subtitle={maskEmail(session?.user.email)}
        photo={photo}
        onPhotoSent={reloadPhoto}
        onPress={() => router.push('/perfil')}
        stats={[
          { value: String(stats.rides), label: 'corridas' },
          { value: stats.rating != null ? `★ ${stats.rating.toFixed(2).replace('.', ',')}` : '★ —', label: 'sua nota' },
          { value: since, label: 'na VELO desde' },
        ]}
      />

      {/* Pacote 40: cada opção aparece uma vez só. Perfil, Ajuda e Sair ficam na Configuração. */}
      <MenuSection title="Viagens">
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
        <MenuRow
          icon="card-outline"
          title="Cartão no app"
          subtitle="Crédito ou débito automático — em construção (ativa com o CNPJ)"
          right={<Badge label="Em breve" tone="brand" />}
          onPress={() => router.push('/cartao')}
        />
        <View style={{ padding: 16, gap: 10 }}>
          <T v="strong" style={{ fontSize: 14 }}>
            Forma de pagamento padrão
          </T>
          <Segmented
            options={[
              { key: 'pix', label: 'Pix', icon: 'qr-code-outline' },
              { key: 'cash', label: 'Dinheiro', icon: 'cash-outline' },
              { key: 'card', label: 'Cartão', icon: 'card-outline' },
            ]}
            value={settings.defaultPayment}
            onChange={(k) => updateSettings({ defaultPayment: k })}
          />
          <T v="caption" style={{ fontSize: 12 }}>
            Já vem marcada ao pedir uma corrida. Dá para trocar na hora. Cartão: crédito ou débito na maquininha do motorista.
          </T>
        </View>
      </MenuSection>

      <MenuSection title="Vantagens">
        <MenuRow icon="sparkles-outline" title="Velo Benefícios" subtitle="Velo Coin e vantagens para quem viaja" onPress={() => router.push('/beneficios')} last />
      </MenuSection>

      <MenuSection>
        <MenuRow
          icon="settings-outline"
          title="Configuração"
          subtitle="Conta, mapa, avisos, ajuda e segurança"
          onPress={() => router.push('/config')}
          last
        />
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
