import { useCallback, useEffect, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Button, Card, Chip, Icon, Row, T, colors, type IconName } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dayMonth, money } from '@/lib/format';
import { callPhone } from '@/lib/geo';
import { errorMessage, supabase } from '@/lib/supabase';
import type { CarryCategory, CarryPlan, CarrySubscription } from '@/lib/types';

const categories: Record<CarryCategory, { label: string; icon: IconName }> = {
  oficina: { label: 'Oficina', icon: 'construct-outline' },
  lava_jato: { label: 'Lava-jato', icon: 'water-outline' },
  locadora: { label: 'Locadora', icon: 'car-outline' },
  loja: { label: 'Loja', icon: 'bag-handle-outline' },
  alimentacao: { label: 'Alimentação', icon: 'restaurant-outline' },
  outro: { label: 'Outros', icon: 'apps-outline' },
};

const subStatus: Record<CarrySubscription['status'], { label: string; tone: 'brand' | 'warning' | 'neutral' | 'info' }> = {
  active: { label: 'Ativo', tone: 'brand' },
  suspended: { label: 'Suspenso', tone: 'warning' },
  cancelled: { label: 'Cancelado', tone: 'neutral' },
  finished: { label: 'Quitado', tone: 'info' },
};

function priceText(p: { price_cents: number; billing: string; installments: number }) {
  if (p.billing === 'monthly') return `${money(p.price_cents)}/mês · em 2 metades semanais`;
  if (p.installments > 1) return `${money(p.price_cents)} · ${p.installments}x semanais de ${money(Math.ceil(p.price_cents / p.installments))}`;
  return `${money(p.price_cents)} · desconto no próximo acerto`;
}

export default function Carry() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [plans, setPlans] = useState<CarryPlan[]>([]);
  const [subs, setSubs] = useState<CarrySubscription[]>([]);
  const [rules, setRules] = useState<{ carry_cap_pct: number; carry_min_week_cents: number } | null>(null);
  const [filter, setFilter] = useState<CarryCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [missingSetup, setMissingSetup] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    const [p, s, f] = await Promise.all([
      supabase
        .from('carry_plans')
        .select('id, title, description, price_cents, billing, installments, grace_days, active, partner:carry_partners(name, category, phone, address)')
        .eq('active', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('carry_subscriptions')
        .select('id, plan_id, status, price_cents, billing, installments, grace_days, benefits_from, created_at, plan:carry_plans(title, partner:carry_partners(name, phone)), carry_installments(amount_cents, status, due_week)')
        .eq('driver_id', uid)
        .order('created_at', { ascending: false }),
      supabase.from('fare_settings').select('carry_cap_pct, carry_min_week_cents').single(),
    ]);
    setMissingSetup(Boolean(p.error));
    setPlans((p.data as unknown as CarryPlan[]) ?? []);
    setSubs((s.data as unknown as CarrySubscription[]) ?? []);
    setRules((f.data as { carry_cap_pct: number; carry_min_week_cents: number }) ?? null);
    setLoading(false);
  }, [uid]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  function subscribe(plan: CarryPlan) {
    const cap = rules ? `${Number(rules.carry_cap_pct)}%` : 'um percentual';
    Alert.alert(
      `Contratar ${plan.title}?`,
      `${priceText(plan)}.\n\nAutorizo a VELO a lançar as parcelas no meu acerto semanal e repassá-las a ${plan.partner?.name ?? 'o parceiro'}. ` +
        `O desconto nunca passa de ${cap} dos meus ganhos líquidos da semana.` +
        (plan.grace_days > 0 ? `\n\nCarência de ${plan.grace_days} dias a partir do primeiro pagamento.` : ''),
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Contratar',
          onPress: async () => {
            setBusy(plan.id);
            const { error } = await supabase.rpc('subscribe_carry_plan', { p_plan_id: plan.id });
            setBusy(null);
            if (error) return Alert.alert('Não foi possível', errorMessage(error));
            Alert.alert('Plano contratado', 'Mostre esta tela no parceiro para ser atendido.');
            load();
          },
        },
      ]
    );
  }

  function cancel(sub: CarrySubscription) {
    Alert.alert('Cancelar mensalidade?', 'As próximas mensalidades deixam de ser cobradas. O mês em andamento continua devido.', [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Cancelar plano',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('cancel_carry_subscription', { p_id: sub.id });
          if (error) return Alert.alert('Não foi possível', errorMessage(error));
          load();
        },
      },
    ]);
  }

  const openPlanIds = new Set(subs.filter((s) => s.status === 'active' || s.status === 'suspended').map((s) => s.plan_id));
  const usedCategories = Array.from(new Set(plans.map((p) => p.partner?.category ?? 'outro')));
  const visible = plans.filter((p) => filter === 'all' || (p.partner?.category ?? 'outro') === filter);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 18, gap: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.brand} />}>
      <Card style={{ gap: 6, borderColor: colors.brand }}>
        <Row gap={8}>
          <Icon name="shield-checkmark-outline" color={colors.brand} />
          <T v="strong">Como funciona</T>
        </Row>
        <T v="caption">
          Você usa o serviço no parceiro com desconto e paga em parcelas no acerto semanal com a VELO.
          {rules
            ? ` O desconto nunca passa de ${Number(rules.carry_cap_pct)}% dos seus ganhos líquidos da semana, e só acontece em semanas com ganhos acima de ${money(rules.carry_min_week_cents)}.`
            : ''}{' '}
          O que não couber passa para a semana seguinte.
        </T>
      </Card>

      {missingSetup && !loading && (
        <Card style={{ borderColor: colors.warning, flexDirection: 'row', gap: 10 }}>
          <Icon name="warning-outline" color={colors.warning} />
          <T v="caption" style={{ flex: 1 }}>
            O Velo Carry ainda não está ativo no servidor. A equipe VELO precisa concluir a configuração.
          </T>
        </Card>
      )}

      {subs.length > 0 && (
        <View style={{ gap: 10 }}>
          <T v="h2">Meus planos</T>
          {subs.map((s) => (
            <SubscriptionCard key={s.id} sub={s} onCancel={() => cancel(s)} />
          ))}
        </View>
      )}

      <View style={{ gap: 10 }}>
        <T v="h2">Parceiros</T>
        {usedCategories.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <Chip label="Todos" active={filter === 'all'} onPress={() => setFilter('all')} />
            {usedCategories.map((c) => (
              <Chip key={c} label={categories[c].label} active={filter === c} onPress={() => setFilter(c)} />
            ))}
          </ScrollView>
        )}
        {!loading && visible.length === 0 && (
          <T v="caption">Nenhum parceiro disponível ainda. Novos parceiros aparecem aqui assim que a VELO cadastrar.</T>
        )}
        {visible.map((p) => {
          const cat = categories[p.partner?.category ?? 'outro'];
          const has = openPlanIds.has(p.id);
          return (
            <Card key={p.id} style={{ gap: 10 }}>
              <Row gap={12}>
                <View style={styles.catIcon}>
                  <Icon name={cat.icon} size={22} color={colors.brand} />
                </View>
                <View style={{ flex: 1 }}>
                  <T v="strong">{p.title}</T>
                  <T v="caption">
                    {p.partner?.name} · {cat.label}
                  </T>
                </View>
              </Row>
              {!!p.description && <T v="body" style={{ color: colors.muted }}>{p.description}</T>}
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Badge label={priceText(p)} tone="cta" icon="wallet-outline" />
                {p.grace_days > 0 && <Badge label={`Carência ${p.grace_days} dias`} tone="neutral" icon="time-outline" />}
              </Row>
              {!!p.partner?.address && (
                <Row gap={6}>
                  <Icon name="location-outline" size={15} color={colors.muted} />
                  <T v="caption" style={{ flex: 1 }}>
                    {p.partner.address}
                  </T>
                </Row>
              )}
              <Row>
                {!!p.partner?.phone && (
                  <Button
                    title="Ligar"
                    icon="call-outline"
                    variant="secondary"
                    size="md"
                    style={{ flex: 1 }}
                    onPress={() => callPhone(p.partner?.phone)}
                  />
                )}
                <Button
                  title={has ? 'Contratado' : 'Contratar'}
                  icon={has ? 'checkmark' : 'add'}
                  variant="brand"
                  size="md"
                  style={{ flex: 2 }}
                  disabled={has}
                  loading={busy === p.id}
                  onPress={() => subscribe(p)}
                />
              </Row>
            </Card>
          );
        })}
      </View>
    </ScrollView>
  );
}

function SubscriptionCard({ sub, onCancel }: { sub: CarrySubscription; onCancel: () => void }) {
  const st = subStatus[sub.status];
  const pending = sub.carry_installments.filter((i) => i.status === 'pending');
  const paid = sub.carry_installments.filter((i) => i.status === 'paid');
  const pendingTotal = pending.reduce((a, i) => a + i.amount_cents, 0);
  const paidTotal = paid.reduce((a, i) => a + i.amount_cents, 0);
  const today = new Date().toISOString().slice(0, 10);

  let benefit: string;
  if (sub.status === 'suspended') benefit = 'Benefício suspenso até as parcelas atrasadas serem pagas.';
  else if (!sub.benefits_from) benefit = sub.grace_days > 0 ? `Carência de ${sub.grace_days} dias começa no 1º pagamento.` : 'Liberado após o 1º pagamento.';
  else if (sub.benefits_from > today) benefit = `Benefício liberado a partir de ${dayMonth(sub.benefits_from)}.`;
  else benefit = 'Benefício liberado.';

  return (
    <Card style={{ gap: 8 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="strong">{sub.plan?.title ?? 'Plano'}</T>
          <T v="caption">{sub.plan?.partner?.name}</T>
        </View>
        <Badge label={st.label} tone={st.tone} />
      </Row>
      <T v="caption">{priceText(sub)}</T>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="caption">Pago: {money(paidTotal)}</T>
        <T v="caption" style={pendingTotal > 0 ? { color: colors.warning } : undefined}>
          A pagar: {money(pendingTotal)}
        </T>
      </Row>
      <Row gap={6}>
        <Icon
          name={sub.status === 'suspended' ? 'alert-circle-outline' : 'information-circle-outline'}
          size={15}
          color={sub.status === 'suspended' ? colors.warning : colors.muted}
        />
        <T v="caption" style={{ flex: 1 }}>
          {benefit}
        </T>
      </Row>
      {sub.billing === 'monthly' && (sub.status === 'active' || sub.status === 'suspended') && (
        <Button title="Cancelar mensalidade" variant="ghost" size="md" onPress={onCancel} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  catIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(0,205,149,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
