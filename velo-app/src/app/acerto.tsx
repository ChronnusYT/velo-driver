import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { PixPayCard } from '@/components/pix-pay-card';
import { Button, Icon, Row, T, colors, fonts, radius } from '@/components/ui';
import { money } from '@/lib/format';
import { supabase } from '@/lib/supabase';

interface Debt {
  current_week_cents: number;
  closed_open_cents: number;
  overdue_cents: number;
  mode: 'off' | 'warn' | 'block';
  limit_cents: number;
  grace_days: number;
  blocked: boolean;
  warn: boolean;
  pix_key: string | null;
  pix_name: string | null;
}

/**
 * Acerto com a VELO: o motorista nunca paga antes de trabalhar. A comissão das
 * corridas (pagas direto a ele) fica para o acerto semanal; aqui ele vê quanto
 * deve e paga pelo Pix da VELO.
 */
export default function Acerto() {
  const [debt, setDebt] = useState<Debt | null>(null);
  const [missing, setMissing] = useState(false);
  // comissão atual do painel (Tarifa e regras); sem leitura, o texto não mostra número
  const [pct, setPct] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, fs] = await Promise.all([
      supabase.rpc('my_debt'),
      supabase.from('fare_settings').select('commission_pct').eq('id', 1).single(),
    ]);
    if (fs.data?.commission_pct != null) setPct(Number(fs.data.commission_pct));
    if (error) return setMissing(true);
    setDebt(data as Debt);
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  if (missing) {
    return (
      <View style={styles.center}>
        <T v="caption" style={{ textAlign: 'center' }}>Acerto indisponível no momento. Veja seus valores em Ganhos.</T>
      </View>
    );
  }
  if (!debt) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const toPay = debt.closed_open_cents;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {debt.blocked ? (
        <View style={[styles.alert, { backgroundColor: colors.dangerBg }]}>
          <Icon name="lock-closed" size={20} color={colors.danger} />
          <T style={{ flex: 1, color: colors.danger, fontFamily: fonts.semibold }}>
            Você tem {money(debt.overdue_cents)} em atraso. Acerte para voltar a aceitar corridas.
          </T>
        </View>
      ) : debt.warn ? (
        <View style={[styles.alert, { backgroundColor: colors.warningBg }]}>
          <Icon name="alert-circle" size={20} color={colors.warning} />
          <T style={{ flex: 1, color: colors.warning, fontFamily: fonts.semibold }}>
            Você tem {money(debt.overdue_cents)} de semanas anteriores para acertar.
          </T>
        </View>
      ) : (
        <View style={[styles.alert, { backgroundColor: colors.brandBg }]}>
          <Icon name="checkmark-circle" size={20} color={colors.brand} />
          <T style={{ flex: 1, color: colors.brand, fontFamily: fonts.semibold }}>Seu acerto está em dia.</T>
        </View>
      )}

      <View style={styles.box}>
        <Row style={styles.row}>
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: fonts.medium }}>Semanas fechadas para acertar</T>
            <T v="caption" style={{ fontSize: 12 }}>{pct != null ? `Comissão de ${String(pct).replace('.', ',')}% das corridas já fechadas` : 'Comissão VELO das corridas já fechadas'}</T>
          </View>
          <T style={styles.value}>{money(debt.closed_open_cents)}</T>
        </Row>
        <Row style={[styles.row, styles.sepTop]}>
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: fonts.medium }}>Semana atual (estimativa)</T>
            <T v="caption" style={{ fontSize: 12 }}>Entra no acerto quando a semana fechar</T>
          </View>
          <T style={[styles.value, { color: colors.muted }]}>{money(debt.current_week_cents)}</T>
        </Row>
      </View>

      {toPay > 0 &&
        (debt.pix_key ? (
          <View style={{ gap: 8 }}>
            <T v="strong">Pagar pelo Pix da VELO</T>
            <PixPayCard pix={{ type: 'aleatoria', key: debt.pix_key, name: debt.pix_name }} amountCents={toPay} driverName={debt.pix_name || 'VELO'} />
            <T v="caption">Depois de pagar, a equipe confirma o acerto no painel e o aviso some.</T>
          </View>
        ) : (
          <T v="caption">Para pagar, fale com a equipe em Menu › Fale com a VELO.</T>
        ))}

      <View style={[styles.box, { padding: 14, gap: 6 }]}>
        <T v="strong">Como funciona</T>
        <T v="caption">• Você não paga nada antes de trabalhar. O passageiro paga a corrida direto para você.</T>
        <T v="caption">• A comissão da VELO{pct != null ? ` (${String(pct).replace('.', ',')}%)` : ''} é somada na semana e acertada depois que a semana fecha.</T>
        <T v="caption">• As corridas não pagas cobertas pelo Velo Coin e os Velo Coins usados pelos passageiros entram a seu favor.</T>
        {debt.mode === 'block' && (
          <T v="caption">
            • Se o acerto ficar {debt.grace_days} dias atrasado e passar de {money(debt.limit_cents)}, novas corridas ficam pausadas até acertar.
          </T>
        )}
      </View>

      <Button title="Ver ganhos da semana" variant="secondary" icon="wallet-outline" onPress={() => router.push('/ganhos')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: radius.md },
  box: { borderRadius: radius.lg, backgroundColor: colors.surface },
  row: { alignItems: 'center', paddingHorizontal: 14, minHeight: 64, gap: 10 },
  sepTop: { borderTopWidth: 1, borderTopColor: colors.border },
  value: { fontFamily: fonts.bold, fontSize: 18, color: colors.text },
});
