import { GIROBACK_VISIVEL } from '@/lib/features';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Card, Divider, Icon, Row, T, colors, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { HIDDEN_MONEY, money, weekRange } from '@/lib/format';
import { updateSettings, useSettings } from '@/lib/settings';
import { levelInfo } from '@/lib/levels';
import { supabase } from '@/lib/supabase';
import type { DriverLevel, WeekPreview, WeeklyStatement } from '@/lib/types';


export default function Ganhos() {
  const { session } = useAuth();
  const { hideMoney } = useSettings();
  const uid = session?.user.id;
  const [level, setLevel] = useState<DriverLevel | null>(null);
  const [week, setWeek] = useState<WeekPreview | null>(null);
  const [statements, setStatements] = useState<WeeklyStatement[]>([]);
  const [missingSetup, setMissingSetup] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    const [lv, wk, st] = await Promise.all([
      supabase.rpc('driver_level'),
      supabase.rpc('my_week_preview'),
      supabase.from('weekly_statements').select('*').eq('driver_id', uid).order('week_start', { ascending: false }).limit(12),
    ]);
    // sem as migrações Velo 08/09 rodadas no Supabase, as funções não existem
    setMissingSetup(Boolean(lv.error || wk.error));
    setLevel((lv.data as DriverLevel) ?? null);
    setWeek((wk.data as WeekPreview) ?? null);
    setStatements((st.data as WeeklyStatement[]) ?? []);
    setLoading(false);
  }, [uid]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 18, gap: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.brand} />}>
      {missingSetup && !loading && (
        <Card style={{ borderColor: colors.warning, flexDirection: 'row', gap: 10 }}>
          <Icon name="warning-outline" color={colors.warning} />
          <T v="caption" style={{ flex: 1 }}>
            Esta tela ainda não está ativa no servidor. A equipe VELO precisa concluir a configuração.
          </T>
        </Card>
      )}

      <Pressable
        onPress={() => updateSettings({ hideMoney: !hideMoney })}
        accessibilityRole="button"
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-end', opacity: pressed ? 0.6 : 1 })}>
        <Icon name={hideMoney ? 'eye-outline' : 'eye-off-outline'} size={18} color={colors.muted} />
        <T v="caption">{hideMoney ? 'Mostrar valores' : 'Esconder valores'}</T>
      </Pressable>
            {level && <LevelCard level={level} />}
      {week && <WeekCard week={week} />}

      <View style={{ gap: 10 }}>
        <T v="h2">Acertos fechados</T>
        {statements.length === 0 ? (
          <T v="caption">Os acertos aparecem aqui depois que a semana é fechada pela VELO (toda segunda-feira).</T>
        ) : (
          statements.map((s) => <StatementRow key={s.id} s={s} />)
        )}
      </View>
    </ScrollView>
  );
}

/** Pacote 40: valores escondidos quando o motorista toca no olho. */
function useMoney() {
  const { hideMoney } = useSettings();
  return (cents: number) => (hideMoney ? HIDDEN_MONEY : money(cents));
}

function LevelCard({ level }: { level: DriverLevel }) {
  const info = levelInfo[level.level];
  const next = level.next ? levelInfo[level.next] : null;
  return (
    <Card style={{ gap: 14 }}>
      <Row gap={12}>
        <View style={[styles.levelIcon, { borderColor: info.color }]}>
          <Icon name={info.icon} size={26} color={info.color} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="overline">SEU NÍVEL</T>
          <T v="title" style={{ color: info.color }}>
            {info.label}
          </T>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <T v="strong">{level.rides} corridas</T>
          <T v="caption">{Number(level.km).toFixed(0)} km com passageiro</T>
        </View>
      </Row>
      {next && level.need_rides != null && (
        <>
          <Divider />
          <T v="caption">Para chegar ao nível {next.label}:</T>
          <Progress
            label="Corridas"
            value={level.rides}
            goal={level.need_rides}
            text={`${level.rides} de ${level.need_rides}`}
          />
          <Progress
            label="Nota média"
            value={Number(level.rating)}
            goal={Number(level.need_rating)}
            text={`${Number(level.rating).toFixed(2)} de ${Number(level.need_rating).toFixed(1)}`}
          />
          <Progress
            label="Tempo de VELO"
            value={level.months}
            goal={level.need_months ?? 1}
            text={`${level.months} de ${level.need_months} meses`}
          />
        </>
      )}
    </Card>
  );
}

function Progress({ label, value, goal, text }: { label: string; value: number; goal: number; text: string }) {
  const pct = Math.max(0, Math.min(1, goal > 0 ? value / goal : 1));
  const done = value >= goal;
  return (
    <View style={{ gap: 6 }} accessibilityLabel={`${label}: ${text}`}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="caption" style={{ color: colors.text }}>
          {label}
        </T>
        <Row gap={4}>
          {done && <Icon name="checkmark-circle" size={14} color={colors.brand} />}
          <T v="caption">{text}</T>
        </Row>
      </Row>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: done ? colors.brand : colors.amber }]} />
      </View>
    </View>
  );
}

function Line({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <View style={{ flex: 1, paddingRight: 8 }}>
        <T v="body">{label}</T>
        {hint && <T v="caption">{hint}</T>}
      </View>
      <T v="strong" style={tone ? { color: tone } : undefined}>
        {value}
      </T>
    </Row>
  );
}

function WeekCard({ week }: { week: WeekPreview }) {
  const m = useMoney();
  const bal = week.balance_estimate_cents;
  return (
    <Card style={{ gap: 12 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View>
          <T v="overline">ESTA SEMANA</T>
          <T v="h2">{weekRange(week.week_start)}</T>
        </View>
        <Badge label={`${week.rides} corrida${week.rides === 1 ? '' : 's'} · ${Number(week.km).toFixed(0)} km`} tone="info" />
      </Row>
      <Line label="Recebido dos passageiros" value={m(week.gross_cents)} />
      <Line label="Comissão VELO" value={`− ${m(week.commission_cents)}`} tone={colors.muted} />
      {(GIROBACK_VISIVEL || week.giroback_cents > 0) && (
        <Line label="Giro-Back" value={`+ ${m(week.giroback_cents)}`} tone={colors.brand} />
      )}
      <Divider />
      <Line label="Seus ganhos líquidos" value={m(week.net_earnings_cents)} />
      {week.carry_due_cents > 0 && (
        <Line
          label="Velo Carry (estimado)"
          value={`− ${m(week.carry_estimate_cents)}`}
          tone={colors.muted}
          hint={
            week.carry_estimate_cents < week.carry_due_cents
              ? `Teto de ${Number(week.carry_cap_pct)}% dos ganhos. O restante (${m(week.carry_due_cents - week.carry_estimate_cents)}) passa para a próxima semana.`
              : `Teto de ${Number(week.carry_cap_pct)}% dos ganhos líquidos.`
          }
        />
      )}
      <View style={[styles.balance, { borderColor: bal >= 0 ? colors.brand : colors.amber }]}>
        <T v="overline">ACERTO PREVISTO COM A VELO</T>
        <T v="money" style={{ color: bal >= 0 ? colors.brand : colors.warning }}>
          {m(Math.abs(bal))}
        </T>
        <T v="caption">
          {bal > 0
            ? 'A VELO te paga este valor no fechamento da semana.'
            : bal < 0
              ? 'Você paga este valor à VELO via Pix no fechamento da semana.'
              : 'Nada a acertar até agora.'}
        </T>
      </View>
    </Card>
  );
}

function StatementRow({ s }: { s: WeeklyStatement }) {
  const m = useMoney();
  const bal = s.balance_cents;
  return (
    <Card style={{ gap: 8 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="strong">{weekRange(s.week_start)}</T>
        <Badge label={s.status === 'settled' ? 'Acertado' : 'Em aberto'} tone={s.status === 'settled' ? 'brand' : 'cta'} />
      </Row>
      <T v="caption">
        {s.rides_count} corridas · recebido {m(s.gross_cents)} · comissão {m(s.commission_cents)} · Giro-Back{' '}
        {m(s.giroback_cents)}
        {s.carry_cents > 0 ? ` · Carry ${m(s.carry_cents)}` : ''}
      </T>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="caption">{bal >= 0 ? 'VELO paga a você' : 'Você paga à VELO'}</T>
        <T v="strong" style={{ color: bal >= 0 ? colors.brand : colors.warning }}>
          {m(Math.abs(bal))}
        </T>
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  levelIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface2,
  },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  balance: { borderWidth: 1.5, borderRadius: radius.md, padding: 14, gap: 4, backgroundColor: colors.surface2 },
});
