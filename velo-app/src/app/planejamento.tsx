import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { MenuSection } from '@/components/menu-list';
import { Button, Icon, Row, Segmented, T, colors, fonts, radius, type IconName } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import type { DriverSummary } from '@/lib/driver-summary';
import {
  DEFAULT_HISTORY,
  computePlan,
  estimateKmPerLiter,
  getPlan,
  savePlan,
  type EarningsPlan,
  type Fuel,
  type History,
  type PlanPeriod,
} from '@/lib/earnings-plan';
import { money } from '@/lib/format';
import { supabase } from '@/lib/supabase';

type RideRow = { fare_cents: number; commission_cents: number | null; distance_km: number; accepted_at: string | null; completed_at: string };

const PERIOD_LABEL: Record<PlanPeriod, string> = { dia: 'por dia', semana: 'por semana', mes: 'por mês' };
const round1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
const toCents = (txt: string) => Math.round(Number(txt.replace(/\./g, '').replace(',', '.')) * 100) || 0;
const toText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
/** Segunda-feira 00:00 da semana atual (horário do celular). */
function weekStart(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/**
 * Planejamento de Ganhos: o motorista diz quanto quer levar para casa e o app
 * calcula por dia, semana, mês e hora, quantas corridas e quanto vai de
 * gasolina (pelo modelo do veículo). Se ele ficar um dia sem rodar, o app
 * sugere como recuperar; se estiver adiantado, sugere aumentar a meta.
 */
export default function Planejamento() {
  const uid = useAuth().session?.user.id;
  const [plan, setPlan] = useState<EarningsPlan>(() => getPlan());
  const [goalTxt, setGoalTxt] = useState(() => toText(getPlan().goalCents));
  const [priceTxt, setPriceTxt] = useState(() => toText(getPlan().fuelPriceCents));
  const [kmlTxt, setKmlTxt] = useState(() => (getPlan().kmPerLiter ? String(getPlan().kmPerLiter).replace('.', ',') : ''));
  const [vehicle, setVehicle] = useState<{ model: string | null; isMoto: boolean }>({ model: null, isMoto: false });
  const [hist, setHist] = useState<History>(DEFAULT_HISTORY);
  // Pacote 62 (B20): comissão vigente lida do servidor (como no Acerto),
  // sem número fixo — antes a meta saía com 15%.
  const [commissionPct, setCommissionPct] = useState<number | null>(null);
  const [week, setWeek] = useState<{ byDay: number[]; ridesByDay: number[] }>({ byDay: Array(7).fill(0), ridesByDay: Array(7).fill(0) });
  const [loading, setLoading] = useState(false);

  const update = useCallback((patch: Partial<EarningsPlan>) => {
    setPlan((p) => {
      const next = { ...p, ...patch };
      savePlan(next);
      return next;
    });
  }, []);

  const estKml = estimateKmPerLiter(vehicle.model, vehicle.isMoto, plan.fuel);
  const kml = plan.kmPerLiter ?? estKml;

  const load = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [{ data: sum }, { data: rides }, { data: fs }] = await Promise.all([
      supabase.rpc('my_driver_summary'),
      supabase
        .from('rides')
        .select('fare_cents, commission_cents, distance_km, accepted_at, completed_at')
        .eq('driver_id', uid)
        .eq('status', 'completed')
        .gte('completed_at', since.toISOString())
        .order('completed_at', { ascending: true }),
      supabase.from('fare_settings').select('commission_pct').eq('id', 1).single(),
    ]);
    setLoading(false);
    const pct = (fs as { commission_pct?: number | string | null } | null)?.commission_pct;
    if (pct != null && Number.isFinite(Number(pct))) setCommissionPct(Number(pct));
    const s = sum as DriverSummary | null;
    const cats = s?.categories ?? [];
    const isMoto = cats.some((c) => c.includes('moto')) && !cats.includes('carro');
    setVehicle({ model: s?.vehicle?.model ?? null, isMoto });

    const list = (rides ?? []) as RideRow[];
    // comissão de cada corrida vem gravada nela; sem o dado, usa a vigente
    const pctNow = pct != null && Number.isFinite(Number(pct)) ? Number(pct) : null;
    const net = (r: RideRow) =>
      Number(r.fare_cents) -
      Number(r.commission_cents ?? (pctNow != null ? Math.round((Number(r.fare_cents) * pctNow) / 100) : 0));
    if (list.length >= 5) {
      // corridas por hora: em cada dia, do primeiro aceite à última corrida
      const days = new Map<string, { first: number; last: number; n: number }>();
      list.forEach((r) => {
        const k = r.completed_at.slice(0, 10);
        const a = new Date(r.accepted_at ?? r.completed_at).getTime();
        const b = new Date(r.completed_at).getTime();
        const d = days.get(k) ?? { first: a, last: b, n: 0 };
        days.set(k, { first: Math.min(d.first, a), last: Math.max(d.last, b), n: d.n + 1 });
      });
      const hours = [...days.values()].reduce((acc, d) => acc + Math.max(1, (d.last - d.first) / 3600000), 0);
      setHist({
        netPerRide: list.reduce((acc, r) => acc + net(r), 0) / list.length,
        kmPerRide: list.reduce((acc, r) => acc + Number(r.distance_km ?? 0), 0) / list.length + 2.5, // + ida até o passageiro
        ridesPerHour: Math.max(0.5, Math.min(4, list.length / Math.max(1, hours))),
        fromHistory: true,
      });
    } else {
      setHist(DEFAULT_HISTORY);
    }
    const start = weekStart().getTime();
    const byDay = Array(7).fill(0);
    const ridesByDay = Array(7).fill(0);
    list.forEach((r) => {
      const t = new Date(r.completed_at).getTime();
      if (t < start) return;
      const i = Math.min(6, Math.floor((t - start) / (24 * 3600000)));
      byDay[i] += net(r);
      ridesByDay[i] += 1;
    });
    setWeek({ byDay, ridesByDay });
  }, [uid]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const r = useMemo(() => computePlan(plan, hist, kml, commissionPct), [plan, hist, kml, commissionPct]);

  // gasolina estimada das corridas já feitas (para chegar no "no bolso")
  const fuelPerRide = (hist.kmPerRide / Math.max(1, kml)) * plan.fuelPriceCents;
  const pocket = week.byDay.map((v, i) => Math.max(0, v - week.ridesByDay[i] * fuelPerRide));
  const todayIdx = (new Date().getDay() + 6) % 7;
  const today = pocket[todayIdx];
  const beforeToday = pocket.slice(0, todayIdx).reduce((a, b) => a + b, 0);
  const weekSoFar = beforeToday + today;
  const days = plan.daysPerWeek;
  const expectedBefore = r.day * Math.min(todayIdx, days);
  const remaining = Math.max(1, days - Math.min(todayIdx, days));
  const neededPerDay = Math.max(0, (r.week - beforeToday) / remaining);
  const yesterdayMissed = todayIdx > 0 && todayIdx <= days && week.ridesByDay[todayIdx - 1] === 0;
  const behind = beforeToday < expectedBefore * 0.95 && neededPerDay > r.day * 1.02;
  const ahead = todayIdx > 0 && beforeToday > expectedBefore * 1.1 && expectedBefore > 0;
  const extraRides = (neededPerDay - r.day) / Math.max(1, r.profitPerRide);
  const extraHours = extraRides / Math.max(0.5, hist.ridesPerHour);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 48 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
        <View style={styles.hero}>
          <T style={styles.heroLabel}>QUANTO VOCÊ QUER LEVAR PARA CASA</T>
          <Row gap={6} style={{ alignItems: 'center' }}>
            <T style={styles.heroCur}>R$</T>
            <TextInput
              value={goalTxt}
              onChangeText={setGoalTxt}
              onEndEditing={() => {
                const c = toCents(goalTxt);
                if (c > 0) update({ goalCents: c });
                setGoalTxt(toText(c > 0 ? c : plan.goalCents));
              }}
              keyboardType="decimal-pad"
              style={styles.heroInput}
              accessibilityLabel="Meta em reais"
            />
          </Row>
          <Row gap={8}>
            {(['dia', 'semana', 'mes'] as PlanPeriod[]).map((p) => (
              <Pressable
                key={p}
                onPress={() => update({ period: p })}
                style={[styles.periodChip, plan.period === p && styles.periodOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: plan.period === p }}>
                <T style={[styles.periodTxt, plan.period === p && { color: colors.ctaText }]}>{PERIOD_LABEL[p]}</T>
              </Pressable>
            ))}
          </Row>
          <T style={styles.heroHint}>Já sem a comissão da VELO e sem a gasolina.</T>
        </View>

        <View style={styles.grid}>
          <Box icon="sunny-outline" label="Por dia" value={money(r.day)} />
          <Box icon="calendar-outline" label="Por semana" value={money(r.week)} />
          <Box icon="calendar-number-outline" label="Por mês" value={money(r.month)} />
          <Box icon="time-outline" label="Por hora" value={money(r.hour)} />
        </View>

        <MenuSection title="Para chegar lá, por dia">
          <Line icon="car-outline" label="Corridas" value={`≈ ${Math.ceil(r.ridesPerDay)}`} />
          <Line icon="hourglass-outline" label="Horas rodando" value={`≈ ${round1(r.hoursNeeded)} h`} hint={`você planejou ${plan.hoursPerDay} h`} />
          <Line icon="speedometer-outline" label="Km rodados" value={`≈ ${Math.round(r.kmPerDay)} km`} />
          <Line icon="cash-outline" label="Valor das corridas (bruto)" value={r.grossDay != null ? money(r.grossDay) : '—'} last />
        </MenuSection>

        <MenuSection
          title="Gasolina"
          footer={`Consumo ${plan.kmPerLiter ? 'informado por você' : `estimado para ${vehicle.model ?? (vehicle.isMoto ? 'moto' : 'carro')}`}: ${round1(kml)} km/l. Corrija abaixo se o seu for diferente.`}>
          <Line icon="water-outline" label="Por dia" value={`${money(r.fuelDay)} · ${round1(r.litersPerDay)} l`} />
          <Line icon="water-outline" label="Por semana" value={money(r.fuelWeek)} />
          <Line icon="water-outline" label="Por mês" value={money(r.fuelMonth)} last />
        </MenuSection>

        <MenuSection title="Seu progresso">
          <View style={{ padding: 14, gap: 12 }}>
            <Progress label="Hoje" value={today} goal={r.day} />
            <Progress label="Nesta semana" value={weekSoFar} goal={r.week} />
          </View>
        </MenuSection>

        {(behind || yesterdayMissed) && (
          <View style={[styles.tip, { borderColor: colors.amber }]}>
            <Row gap={8}>
              <Icon name="refresh-circle-outline" size={22} color={colors.warning} />
              <T style={styles.tipTitle}>{yesterdayMissed ? 'Ontem você não rodou' : 'Você está um pouco abaixo da meta'}</T>
            </Row>
            <T style={styles.tipText}>
              Para fechar a semana em {money(r.week)}, faça {money(neededPerDay)} por dia nos próximos {remaining} dia{remaining > 1 ? 's' : ''}
              {extraRides > 0.2 ? ` (≈ +${Math.ceil(extraRides)} corrida${Math.ceil(extraRides) > 1 ? 's' : ''} ou +${round1(extraHours)} h por dia)` : ''}.
            </T>
            <T v="caption">Dica: horários de pico (manhã cedo e fim da tarde) e o mapa de calor ajudam a recuperar mais rápido.</T>
          </View>
        )}
        {ahead && !behind && (
          <View style={[styles.tip, { borderColor: colors.brand }]}>
            <Row gap={8}>
              <Icon name="trophy-outline" size={22} color={colors.brand} />
              <T style={styles.tipTitle}>Você está adiantado {money(beforeToday - expectedBefore)}</T>
            </Row>
            <T style={styles.tipText}>Que tal aumentar a meta em 10%? Você continua no ritmo que já está fazendo.</T>
            <Button
              title={`Aumentar para ${money(Math.round(plan.goalCents * 1.1))} ${PERIOD_LABEL[plan.period]}`}
              size="md"
              variant="secondary"
              onPress={() => {
                const c = Math.round(plan.goalCents * 1.1);
                update({ goalCents: c });
                setGoalTxt(toText(c));
              }}
            />
          </View>
        )}

        <MenuSection title="Sua rotina">
          <Stepper label="Dias por semana" value={plan.daysPerWeek} min={1} max={7} onChange={(v) => update({ daysPerWeek: v })} />
          <Stepper label="Horas por dia" value={plan.hoursPerDay} min={1} max={14} onChange={(v) => update({ hoursPerDay: v })} last />
        </MenuSection>

        <MenuSection title="Combustível">
          <View style={{ padding: 14, gap: 12 }}>
            <Segmented<Fuel>
              value={plan.fuel}
              onChange={(f) => {
                const price = f === 'etanol' ? 439 : 629;
                update({ fuel: f, fuelPriceCents: price });
                setPriceTxt(toText(price));
              }}
              options={[
                { key: 'gasolina', label: 'Gasolina', icon: 'flame-outline' },
                { key: 'etanol', label: 'Etanol', icon: 'leaf-outline' },
              ]}
            />
            <Row gap={10}>
              <Field
                label="Preço do litro (R$)"
                value={priceTxt}
                onChange={setPriceTxt}
                onDone={() => {
                  const c = toCents(priceTxt);
                  if (c > 0) update({ fuelPriceCents: c });
                  setPriceTxt(toText(c > 0 ? c : plan.fuelPriceCents));
                }}
              />
              <Field
                label="Seu consumo (km/l)"
                value={kmlTxt}
                placeholder={round1(estKml)}
                onChange={setKmlTxt}
                onDone={() => {
                  const v = Number(kmlTxt.replace(',', '.'));
                  update({ kmPerLiter: v > 0 ? v : null });
                }}
              />
            </Row>
          </View>
        </MenuSection>

        <T v="caption" style={{ fontSize: 12, paddingHorizontal: 4 }}>
          {hist.fromHistory
            ? `Cálculo com as suas corridas dos últimos 30 dias: ${money(Math.round(hist.netPerRide))} líquidos e ${round1(hist.kmPerRide)} km por corrida, ${round1(hist.ridesPerHour)} corridas por hora.`
            : 'Você ainda tem poucas corridas na VELO: o cálculo usa médias de referência (R$ 10,00 líquidos e 8,5 km por corrida, 2 corridas por hora). Fica mais preciso conforme você roda.'}{' '}
          É uma estimativa para planejar, não uma garantia de ganho.
        </T>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Box({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={styles.box}>
      <Icon name={icon} size={18} color={colors.brand} />
      <T v="caption" style={{ fontSize: 12 }}>
        {label}
      </T>
      <T style={styles.boxValue}>{value}</T>
    </View>
  );
}

function Line({ icon, label, value, hint, last }: { icon: IconName; label: string; value: string; hint?: string; last?: boolean }) {
  return (
    <Row gap={12} style={[styles.line, !last && styles.sep]}>
      <Icon name={icon} size={19} color={colors.muted} />
      <View style={{ flex: 1 }}>
        <T style={{ fontSize: 15, color: colors.text }}>{label}</T>
        {hint ? (
          <T v="caption" style={{ fontSize: 12 }}>
            {hint}
          </T>
        ) : null}
      </View>
      <T style={styles.lineValue}>{value}</T>
    </Row>
  );
}

function Progress({ label, value, goal }: { label: string; value: number; goal: number }) {
  const pct = goal > 0 ? Math.min(1, value / goal) : 0;
  return (
    <View style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T style={{ fontFamily: fonts.semibold, color: colors.text }}>{label}</T>
        <T v="caption">
          {money(Math.round(value))} de {money(Math.round(goal))}
        </T>
      </Row>
      <View style={styles.track} accessibilityLabel={`${label}: ${Math.round(pct * 100)}% da meta`}>
        <View style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: pct >= 1 ? colors.brand : colors.cta }]} />
      </View>
    </View>
  );
}

function Stepper({ label, value, min, max, onChange, last }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; last?: boolean }) {
  return (
    <Row gap={12} style={[styles.line, !last && styles.sep]}>
      <T style={{ flex: 1, fontSize: 15, color: colors.text }}>{label}</T>
      <Pressable onPress={() => onChange(Math.max(min, value - 1))} style={styles.stepBtn} accessibilityRole="button" accessibilityLabel={`Diminuir ${label}`}>
        <Icon name="remove" size={18} />
      </Pressable>
      <T style={[styles.lineValue, { minWidth: 28, textAlign: 'center' }]}>{value}</T>
      <Pressable onPress={() => onChange(Math.min(max, value + 1))} style={styles.stepBtn} accessibilityRole="button" accessibilityLabel={`Aumentar ${label}`}>
        <Icon name="add" size={18} />
      </Pressable>
    </Row>
  );
}

function Field({ label, value, onChange, onDone, placeholder }: { label: string; value: string; onChange: (v: string) => void; onDone: () => void; placeholder?: string }) {
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <T v="caption">{label}</T>
      <TextInput
        value={value}
        onChangeText={onChange}
        onEndEditing={onDone}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType="decimal-pad"
        style={styles.field}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.navy, borderRadius: radius.lg, padding: 18, gap: 12 },
  heroLabel: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 1.2, color: colors.darkMuted },
  heroCur: { fontFamily: fonts.display, fontSize: 28, color: colors.brandBright },
  heroInput: { flex: 1, fontFamily: fonts.display, fontSize: 40, color: '#FFFFFF', paddingVertical: 0, fontVariant: ['tabular-nums'] },
  heroHint: { fontSize: 12, color: colors.darkMuted },
  periodChip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: 'rgba(255,255,255,0.08)' },
  periodOn: { backgroundColor: colors.cta },
  periodTxt: { fontFamily: fonts.semibold, fontSize: 13, color: colors.darkText },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  box: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.bg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 4 },
  boxValue: { fontFamily: fonts.display, fontSize: 20, color: colors.text, fontVariant: ['tabular-nums'] },
  line: { paddingHorizontal: 14, paddingVertical: 13, backgroundColor: colors.bg },
  sep: { borderBottomWidth: 1, borderBottomColor: colors.border },
  lineValue: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
  track: { height: 10, borderRadius: 5, backgroundColor: colors.surface2, overflow: 'hidden' },
  fill: { height: 10, borderRadius: 5 },
  tip: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1.5, padding: 14, gap: 8 },
  tipTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  tipText: { fontSize: 14, lineHeight: 20, color: colors.text },
  stepBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  field: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12, fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
});
