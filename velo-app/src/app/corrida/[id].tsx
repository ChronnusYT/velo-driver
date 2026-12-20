import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { PhotoAvatar } from '@/components/profile-header';
import { Badge, Icon, Row, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { categoryLabel, money, paymentIn, paymentLabel, shortAddress, statusLabel } from '@/lib/format';
import { errorMessage, settle, supabase } from '@/lib/supabase';
import type { Place, Ride, RideStatus } from '@/lib/types';

/**
 * Detalhes da corrida (Pacote 48) — o "recibo" de Minhas corridas.
 * Motorista: valor, taxa VELO descontada, dinâmica, Velo Coin no acerto e
 * quanto ficou para ele. Passageiro: valor, Velo Coin usado, total pago e
 * Velo Coin ganho. Os dois: rota com paradas, tempo, outra parte e carro.
 * Os dados extras vêm de ride_receipt (SQL Velo 52); sem ele a tela mostra
 * só o que a corrida já tem.
 */
type Receipt = {
  role: 'driver' | 'passenger';
  category_name: string | null;
  commission_pct: number;
  my_rating: number | null;
  coin_earned_cents: number;
  other: { name: string; photo_path?: string | null; vehicle?: { model: string; color: string; plate: string } | null } | null;
};

type FullRide = Ride & { surge_cents?: number; dynamic_cents?: number; cancelled_by?: string | null };

const TONE: Record<RideStatus, 'brand' | 'danger' | 'info' | 'neutral'> = {
  completed: 'brand',
  cancelled: 'danger',
  requested: 'neutral',
  accepted: 'info',
  arriving: 'info',
  in_progress: 'info',
};

const hhmm = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;

function Line({ label, value, hint, strong, minus, plus }: { label: string; value: string; hint?: string; strong?: boolean; minus?: boolean; plus?: boolean }) {
  return (
    <View style={{ gap: 2 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <T style={[{ fontSize: strong ? 16 : 14.5, flex: 1 }, strong && { fontFamily: fonts.bold }]}>{label}</T>
        <T
          style={[
            { fontSize: strong ? 18 : 14.5, fontVariant: ['tabular-nums'] },
            strong && { fontFamily: fonts.display },
            minus && { color: colors.danger },
            plus && { color: colors.brand },
          ]}>
          {minus ? '− ' : plus ? '+ ' : ''}
          {value}
        </T>
      </Row>
      {!!hint && (
        <T v="caption" style={{ fontSize: 12 }}>
          {hint}
        </T>
      )}
    </View>
  );
}

export default function CorridaDetalhe() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const uid = session?.user.id;
  const [ride, setRide] = useState<FullRide | null>(null);
  const [rc, setRc] = useState<Receipt | null>(null);
  const [failed, setFailed] = useState(false);
  // Pacote 62 (B19): "não pagou" já avisado nesta tela
  const [unpaidSent, setUnpaidSent] = useState(false);
  const [openedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!id) return;
    const [{ data, error }, rec] = await Promise.all([
      supabase.from('rides').select('*').eq('id', id).single(),
      supabase.rpc('ride_receipt', { p_ride: id }),
    ]);
    if (error || !data) return setFailed(true);
    setRide(data as FullRide);
    if (!rec.error && rec.data) setRc(rec.data as Receipt);
  }, [id]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  if (failed)
    return (
      <View style={styles.center}>
        <Icon name="alert-circle-outline" size={40} color={colors.muted} />
        <T v="caption">Não foi possível abrir esta corrida.</T>
      </View>
    );
  if (!ride)
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );

  const isDriver = rc ? rc.role === 'driver' : ride.driver_id === uid;
  const fare = Number(ride.fare_cents);
  const commission = Number(ride.commission_cents ?? 0);
  const coin = Number(ride.coin_used_cents ?? 0);
  const surge = Number(ride.surge_cents ?? 0) + Number(ride.dynamic_cents ?? 0);
  const done = ride.status === 'completed';
  const unpaidWindowOpen = !!ride.completed_at && openedAt - new Date(ride.completed_at).getTime() < 3 * 3600 * 1000;
  function confirmUnpaid() {
    Alert.alert(
      'O passageiro não pagou?',
      'O valor será cobrado do saldo Velo Coin do passageiro e repassado a você no acerto semanal. A comissão desta corrida não será cobrada. Avisos falsos bloqueiam sua conta.',
      [
        { text: 'Voltar', style: 'cancel' },
        {
          text: 'Confirmar: não pagou',
          style: 'destructive',
          onPress: async () => {
            const { error } = await settle(supabase.rpc('report_unpaid', { p_ride_id: ride!.id }));
            if (error) return Alert.alert('Não foi possível registrar', errorMessage(error));
            setUnpaidSent(true);
            Alert.alert('Registrado', 'Vamos cobrar do passageiro. O valor aparece no seu acerto semanal.');
          },
        },
      ],
    );
  }
  const cancelled = ride.status === 'cancelled';
  const pct = rc?.commission_pct ?? (fare > 0 ? Math.round((commission / fare) * 1000) / 10 : 0);
  const minutes =
    ride.trip_minutes ??
    (ride.started_at && ride.completed_at ? Math.max(1, Math.round((+new Date(ride.completed_at) - +new Date(ride.started_at)) / 60000)) : null);
  const km = Number(ride.meter_km) > 0 ? Number(ride.meter_km) : Number(ride.distance_km);
  const stops = (ride.stops ?? []) as Place[];
  const when = new Date(ride.created_at);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
      {/* cabeçalho */}
      <View style={styles.hero}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Badge label={statusLabel[ride.status]} tone={TONE[ride.status]} />
          <T v="caption">
            {when.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })} · {hhmm(ride.created_at)}
          </T>
        </Row>
        <T v="caption" style={{ marginTop: 10 }}>
          {isDriver ? (done ? 'Você recebeu' : 'Valor da corrida') : done ? 'Total pago' : 'Valor da corrida'}
        </T>
        <T style={styles.big}>{money(isDriver ? (done ? fare - commission : fare) : done ? fare - coin : fare)}</T>
        <T v="caption">
          {rc?.category_name ?? categoryLabel(ride.category)} · {km.toFixed(1).replace('.', ',')} km
          {minutes ? ` · ${minutes} min` : ''} · {paymentLabel[ride.payment_method]}
        </T>
      </View>

      {/* rota */}
      <MenuSection title="Trajeto">
        <View style={{ padding: 14, gap: 10 }}>
          {[
            { kind: 'from', address: ride.origin_address, time: hhmm(ride.started_at ?? ride.accepted_at) },
            ...stops.map((s) => ({ kind: 'stop', address: s.address, time: null as string | null })),
            { kind: 'to', address: ride.dest_address, time: hhmm(ride.completed_at) },
          ].map((p, i, arr) => (
            <Row key={i} gap={12} style={{ alignItems: 'flex-start' }}>
              <View style={{ alignItems: 'center', width: 12, paddingTop: 5 }}>
                <View style={[styles.dot, p.kind === 'from' && { backgroundColor: colors.brandBright }, p.kind === 'to' && { backgroundColor: colors.ink, borderRadius: 2 }]} />
                {i < arr.length - 1 && <View style={styles.vline} />}
              </View>
              <View style={{ flex: 1 }}>
                <T style={{ fontSize: 14.5, fontFamily: p.kind === 'to' ? fonts.semibold : fonts.regular }} numberOfLines={2}>
                  {shortAddress(p.address)}
                </T>
                {p.kind === 'stop' && (
                  <T v="caption" style={{ fontSize: 12 }}>
                    Parada
                  </T>
                )}
              </View>
              {!!p.time && <T v="caption">{p.time}</T>}
            </Row>
          ))}
        </View>
      </MenuSection>

      {/* valores */}
      <MenuSection title={isDriver ? 'Seus ganhos' : 'Pagamento'}>
        <View style={{ padding: 14, gap: 12 }}>
          {cancelled ? (
            <T v="caption" style={{ fontSize: 13.5 }}>
              Corrida cancelada às {hhmm(ride.cancelled_at)}. {isDriver ? 'Nenhum valor entrou para você nesta corrida.' : 'Nada foi cobrado de você.'}
            </T>
          ) : isDriver ? (
            <>
              <Line label="Valor da corrida" value={money(fare)} hint={surge > 0 ? `Inclui ${money(surge)} de dinâmica` : undefined} />
              <Line label={`Taxa VELO (${String(pct).replace('.', ',')}%)`} value={money(commission)} minus hint="Descontada no acerto semanal" />
              <View style={styles.hr} />
              <Line label="Você recebeu" value={money(fare - commission)} strong plus />
              <View style={styles.box}>
                <Line label={`Recebido do passageiro ${paymentIn[ride.payment_method]}`} value={money(fare - coin)} />
                {coin > 0 && <Line label="Velo Coin do passageiro" value={money(coin)} hint="A VELO te paga no acerto semanal" />}
              </View>
            </>
          ) : (
            <>
              <Line label="Valor da corrida" value={money(fare)} hint={surge > 0 ? `Inclui ${money(surge)} de dinâmica (alta procura)` : undefined} />
              {coin > 0 && <Line label="Velo Coin usado" value={money(coin)} minus />}
              <View style={styles.hr} />
              <Line label={`Total pago ${paymentIn[ride.payment_method]}`} value={money(fare - coin)} strong />
              {!!rc?.coin_earned_cents && rc.coin_earned_cents > 0 && (
                <Line label="Velo Coin ganho nesta corrida" value={`${rc.coin_earned_cents} Velo Coins`} plus hint={`Vale ${money(rc.coin_earned_cents)} nas próximas corridas`} />
              )}
            </>
          )}
        </View>
      </MenuSection>

      {/* outra parte */}
      {rc?.other && (
        <MenuSection title={isDriver ? 'Passageiro' : 'Motorista'}>
          <Row gap={12} style={{ padding: 14 }}>
            <PhotoAvatar name={rc.other.name} path={rc.other.photo_path ?? null} size={48} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fonts.semibold, fontSize: 15 }}>{rc.other.name}</T>
              {rc.other.vehicle && (
                <T v="caption">
                  {rc.other.vehicle.model} · {rc.other.vehicle.color} · {rc.other.vehicle.plate}
                </T>
              )}
            </View>
            {rc.my_rating != null && (
              <Row gap={3}>
                <Icon name="star" size={14} color={colors.star} />
                <T style={{ fontFamily: fonts.semibold }}>{rc.my_rating}</T>
              </Row>
            )}
          </Row>
        </MenuSection>
      )}

      {/* linha do tempo */}
      <MenuSection title="Linha do tempo">
        <View style={{ padding: 14, gap: 8 }}>
          {[
            ['Pedido feito', ride.created_at],
            ['Motorista aceitou', ride.accepted_at],
            ['Viagem começou', ride.started_at],
            ['Chegada ao destino', ride.completed_at],
            ['Cancelada', ride.cancelled_at],
          ]
            .filter(([, t]) => !!t)
            .map(([label, t]) => (
              <Row key={label} style={{ justifyContent: 'space-between' }}>
                <T style={{ fontSize: 14 }}>{label}</T>
                <T v="caption">{hhmm(t)}</T>
              </Row>
            ))}
        </View>
      </MenuSection>

      {/* Pacote 62 (B19): "Não pagou" também pelo histórico, dentro do prazo de 3 h */}
      {isDriver && done && ['cash', 'pix', 'card'].includes(ride.payment_method) && unpaidWindowOpen && !unpaidSent && (
        <MenuSection footer="Avise em até 3 horas depois da corrida. Avisos falsos bloqueiam a conta.">
          <MenuRow
            icon="alert-circle-outline"
            title="O passageiro não pagou"
            subtitle="O valor é cobrado do passageiro e repassado no seu acerto"
            onPress={confirmUnpaid}
            last
          />
        </MenuSection>
      )}

      <MenuSection>
        <MenuRow
          icon="help-buoy-outline"
          title="Ajuda com esta corrida"
          subtitle="Valor, objeto esquecido ou outro problema"
          onPress={() => router.push('/suporte')}
          last
        />
      </MenuSection>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: colors.surface },
  hero: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 16 },
  big: { fontFamily: fonts.display, fontSize: 34, lineHeight: 40, color: colors.text, letterSpacing: -0.5 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.muted },
  vline: { width: 2, flex: 1, minHeight: 18, backgroundColor: colors.border, marginTop: 3 },
  hr: { height: 1, backgroundColor: colors.border },
  box: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 12, gap: 8 },
});
