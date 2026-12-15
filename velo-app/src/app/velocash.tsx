import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { MenuSection } from '@/components/menu-list';
import { Badge, Button, Icon, Input, Row, T, colors, fonts, radius } from '@/components/ui';
import { coinsLabel, money } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';

type Entry = { id: string; ride_id: string | null; amount_cents: number; kind: string; note: string | null; created_at: string };
type Report = { ride_id: string; fare_cents: number; status: 'open' | 'disputed'; created_at: string; can_dispute: boolean };
type Wallet = { balance_cents: number; pct: number; history: Entry[]; open_reports: Report[] };

type KindIcon = 'gift-outline' | 'alert-circle-outline' | 'checkmark-circle-outline' | 'refresh-circle-outline' | 'construct-outline' | 'car-outline';
const KIND: Record<string, { label: string; icon: KindIcon }> = {
  cashback: { label: 'Velo Coin ganho na corrida', icon: 'gift-outline' },
  coin_payment: { label: 'Velo Coin usado numa corrida', icon: 'car-outline' },
  coin_refund: { label: 'Velo Coin devolvido (corrida cancelada)', icon: 'refresh-circle-outline' },
  unpaid_charge: { label: 'Corrida em dinheiro não paga', icon: 'alert-circle-outline' },
  debt_payment: { label: 'Pagamento de pendência', icon: 'checkmark-circle-outline' },
  refund: { label: 'Estorno', icon: 'refresh-circle-outline' },
  admin: { label: 'Ajuste da equipe VELO', icon: 'construct-outline' },
};

/**
 * Velo Coin do passageiro (Pacote 37, no lugar do Velo Cash): pontos ganhos em
 * cada corrida, usados para pagar parte das próximas. 1 Velo Coin = R$ 0,01.
 * Pendências de corrida em dinheiro não paga continuam aparecendo em reais.
 */
export default function VeloCash() {
  const [w, setW] = useState<Wallet | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [dispute, setDispute] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [maxPct, setMaxPct] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    supabase
      .from('fare_settings')
      .select('coin_max_pct')
      .eq('id', 1)
      .single()
      .then(({ data }) => setMaxPct((data as { coin_max_pct?: number } | null)?.coin_max_pct ?? null));
    const { data, error } = await supabase.rpc('my_velo_cash');
    setLoading(false);
    setMissing(Boolean(error));
    if (!error) setW(data as Wallet);
  }, []);

  useFocusEffect(
    useCallback(() => {
      const t = setTimeout(load, 0);
      return () => clearTimeout(t);
    }, [load]),
  );

  async function sendDispute() {
    if (!dispute) return;
    setBusy(true);
    const { error } = await supabase.rpc('dispute_unpaid', { p_ride_id: dispute, p_text: text });
    setBusy(false);
    if (error) return Alert.alert('Não foi possível enviar', errorMessage(error));
    setDispute(null);
    setText('');
    Alert.alert('Contestação enviada', 'A equipe VELO vai analisar e responder em até 2 dias úteis.');
    load();
  }

  const bal = w?.balance_cents ?? 0;
  const debt = bal < 0;

  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <View style={[styles.card, debt && { backgroundColor: colors.dangerDark }]}>
        <Row gap={8}>
          <View style={styles.coin}>
            <T style={styles.coinText}>V</T>
          </View>
          <T v="overline" style={{ color: 'rgba(255,255,255,0.75)' }}>
            {debt ? 'PENDÊNCIA' : 'SEU SALDO VELO COIN'}
          </T>
        </Row>
        <T style={styles.balance}>{debt ? money(-bal) : coinsLabel(bal)}</T>
        <T style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13 }}>
          {debt
            ? 'Regularize para voltar a pedir corridas.'
            : `Vale ${money(bal)} para pagar suas próximas corridas.`}
        </T>
      </View>

      {!debt && (
        <MenuSection title="Como funciona">
          <View style={{ padding: 16, gap: 10 }}>
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Icon name="gift-outline" size={20} color={colors.brand} />
              <T style={styles.howText}>
                Cada corrida concluída rende {String(w?.pct ?? 2).replace('.', ',')}% do valor em Velo Coin. Ex.: corrida de R$ 15,00 = {Math.floor(1500 * (w?.pct ?? 2) / 100)} coins.
              </T>
            </Row>
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Icon name="car-outline" size={20} color={colors.brand} />
              <T style={styles.howText}>
                Ao pedir uma corrida, ligue &quot;Usar Velo Coin&quot;: você paga até {maxPct ?? 50}% da corrida com seus pontos e o resto em Pix ou dinheiro.
              </T>
            </Row>
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Icon name="swap-horizontal-outline" size={20} color={colors.brand} />
              <T style={styles.howText}>1 Velo Coin = R$ 0,01. Se a corrida for cancelada, os pontos voltam para você.</T>
            </Row>
          </View>
        </MenuSection>
      )}

      {missing && (
        <T v="caption" style={{ textAlign: 'center' }}>
          Não foi possível carregar seus Velo Coins agora. Puxe para baixo para tentar de novo.
        </T>
      )}

      {debt && (
        <MenuSection title="Como regularizar">
          <View style={{ padding: 14, gap: 10 }}>
            <T style={{ fontSize: 14, lineHeight: 20 }}>
              1. Faça um Pix de {money(-bal)} para a VELO.{'\n'}2. Envie o comprovante para o suporte.{'\n'}3. A equipe confirma e sua conta é liberada. O valor vai para o motorista.
            </T>
            <Button
              title="Enviar comprovante ao suporte"
              icon="mail-outline"
              size="md"
              onPress={() => router.push({ pathname: '/seguranca', params: { aba: 'ajuda' } })}
            />
            <T v="caption" style={{ fontSize: 12 }}>
              Os Velo Coins das próximas corridas também abatem a pendência automaticamente.
            </T>
          </View>
        </MenuSection>
      )}

      {(w?.open_reports ?? []).length > 0 && (
        <MenuSection title="Cobranças em aberto">
          {w!.open_reports.map((r, i) => (
            <View key={r.ride_id} style={[styles.row, i > 0 && styles.sep]}>
              <Icon name="alert-circle-outline" size={22} color={colors.danger} />
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fonts.semibold }}>Corrida não paga · {money(r.fare_cents)}</T>
                <T v="caption" style={{ fontSize: 12 }}>
                  {new Date(r.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                </T>
              </View>
              {r.status === 'disputed' ? (
                <Badge label="Em análise" tone="info" />
              ) : r.can_dispute ? (
                <Pressable onPress={() => setDispute(r.ride_id)} accessibilityRole="button" hitSlop={8}>
                  <T style={{ color: colors.brand, fontFamily: fonts.semibold }}>Eu paguei</T>
                </Pressable>
              ) : null}
            </View>
          ))}
        </MenuSection>
      )}

      <MenuSection title="Extrato" footer={w && !w.history.length ? 'Seus Velo Coins aparecem aqui depois da primeira corrida.' : undefined}>
        {(w?.history ?? []).map((e, i) => {
          const k = KIND[e.kind] ?? KIND.admin;
          const plus = e.amount_cents > 0;
          return (
            <View key={e.id} style={[styles.row, i > 0 && styles.sep]}>
              <Icon name={k.icon} size={22} color={plus ? colors.brand : colors.danger} />
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fonts.medium, fontSize: 14 }}>{k.label}</T>
                <T v="caption" style={{ fontSize: 12 }}>
                  {new Date(e.created_at).toLocaleDateString('pt-BR')}
                </T>
              </View>
              <T style={{ fontFamily: fonts.semibold, color: plus ? colors.brand : colors.danger }}>
                {plus ? '+' : '−'}
                {e.kind === 'unpaid_charge' || e.kind === 'debt_payment' ? money(Math.abs(e.amount_cents)) : coinsLabel(Math.abs(e.amount_cents))}
              </T>
            </View>
          );
        })}
        {!w?.history.length && <View style={{ height: 1 }} />}
      </MenuSection>

      <Modal visible={dispute != null} transparent animationType="fade" onRequestClose={() => setDispute(null)}>
        <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
          <View style={styles.modal}>
            <T v="h2">Contestar cobrança</T>
            <T v="caption">Conte como pagou (dinheiro na mão, Pix direto ao motorista…). A equipe analisa e, se você tiver razão, devolve o valor.</T>
            <Input value={text} onChangeText={setText} placeholder="O que aconteceu?" multiline maxLength={500} style={{ minHeight: 80 }} />
            <Row gap={10}>
              <Button title="Voltar" variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setDispute(null)} />
              <Button title="Enviar" size="md" style={{ flex: 1 }} loading={busy} disabled={text.trim().length < 10} onPress={sendDispute} />
            </Row>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.navy, borderRadius: radius.lg, padding: 20, gap: 8 },
  balance: { fontFamily: fonts.display, fontSize: 32, lineHeight: 40, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  coin: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.cta, alignItems: 'center', justifyContent: 'center' },
  coinText: { fontFamily: fonts.display, fontSize: 14, color: colors.ctaText },
  howText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.bg },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  backdrop: { flex: 1, backgroundColor: 'rgba(17,20,24,0.45)', justifyContent: 'center', padding: 24 },
  modal: { backgroundColor: colors.bg, borderRadius: radius.lg, padding: 20, gap: 14 },
});
