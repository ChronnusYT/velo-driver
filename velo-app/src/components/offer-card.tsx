import { GIROBACK_VISIVEL } from '@/lib/features';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Vibration, View } from 'react-native';

import { areaOf, money, paymentLabel, shortAddress } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { OpenRide } from '@/lib/types';

import { Button, Row, T, colors, fonts, radius } from './ui';
import { getSettings } from '@/lib/settings';

const SECONDS = 15;

/** Pacote 42: selo de rentabilidade (metas em Configuração › Chamadas). */
const PROFIT = {
  otima: { label: 'Ótima', icon: 'trending-up' as const, bg: '#17D386', fg: '#04103A' },
  media: { label: 'Média', icon: 'remove' as const, bg: '#F5A524', fg: '#04103A' },
  baixa: { label: 'Baixa', icon: 'trending-down' as const, bg: '#F04438', fg: '#FFFFFF' },
};

/** Área de risco (Velo 34) no embarque ou no destino da chamada. */
function useRiskAreas(ride: OpenRide) {
  const [risk, setRisk] = useState<{ name: string; level: string; where: string } | null>(null);
  useEffect(() => {
    let alive = true;
    const check = async (lat: number, lng: number) => {
      const { data, error } = await supabase.rpc('risk_zones_near', { p_lat: lat, p_lng: lng, p_km: 3 });
      if (error || !Array.isArray(data)) return null;
      const hit = (data as { name: string; level: string; radius_m: number; distance_m: number }[])
        .filter((z) => z.distance_m <= z.radius_m)
        .sort((a, b) => (a.level === 'alto' ? -1 : 0) - (b.level === 'alto' ? -1 : 0))[0];
      return hit ?? null;
    };
    Promise.all([check(ride.origin_lat, ride.origin_lng), check(ride.dest_lat, ride.dest_lng)]).then(([o, d]) => {
      if (!alive) return;
      const z = o ?? d;
      setRisk(z ? { name: z.name, level: z.level, where: o && d ? 'no embarque e no destino' : o ? 'no embarque' : 'no destino' } : null);
    });
    return () => {
      alive = false;
    };
  }, [ride.origin_lat, ride.origin_lng, ride.dest_lat, ride.dest_lng]);
  return risk;
}
let giroRate: number | null = null; // centavos por km, lido uma vez

/**
 * Nova corrida em destaque, uma por vez, com 15 s para aceitar (padrão dos apps de mobilidade).
 * Ao zerar, a corrida é ignorada e a próxima aparece.
 * Pacote 35: a contagem continua em 15 s — o artefato pedia 12 s, mas o
 * servidor expira a oferta em 15 s; mudar para 12 s exige decisão do dono.
 * Pacote 36: o botão principal passa a dizer "Aceitar corrida" (texto do
 * protótipo, mesma ação de antes). Valores com números tabulares
 * (não dançam enquanto o cronômetro anda).
 */
export function OfferCard({
  ride,
  more,
  busy,
  onAccept,
  onIgnore,
}: {
  ride: OpenRide;
  more: number;
  busy: boolean;
  onAccept: () => void;
  onIgnore: () => void;
}) {
  const [elapsed, setElapsed] = useState(0); // ms
  // Velo 60: motivos da dinâmica gravados na corrida; se a lista de
  // ofertas não trouxer, busca só desta corrida (sem polling).
  const [dynReasons, setDynReasons] = useState<string[]>(ride.dynamic_reasons ?? []);
  useEffect(() => {
    if (ride.dynamic_reasons?.length || !(Number(ride.surge_cents ?? 0) > 0)) return;
    let alive = true;
    supabase.rpc('ride_dynamic_info', { p_ride_id: ride.id }).then(({ data, error }) => {
      if (!alive || error || !data) return;
      const reasons = (data as { reasons?: string[] }).reasons;
      if (Array.isArray(reasons)) setDynReasons(reasons);
    });
    return () => { alive = false; };
  }, [ride.id, ride.dynamic_reasons, ride.surge_cents]);
  const [rate, setRate] = useState<number | null>(giroRate);
  const ignoreRef = useRef(onIgnore);
  useEffect(() => {
    ignoreRef.current = onIgnore;
  }, [onIgnore]);

  useEffect(() => {
    if (getSettings().vibrate) Vibration.vibrate([0, 250, 120, 250]);
    const started = Date.now();
    const t = setInterval(() => {
      const ms = Date.now() - started;
      setElapsed(ms);
      if (ms >= SECONDS * 1000) {
        clearInterval(t);
        ignoreRef.current();
      }
    }, 200);
    if (giroRate == null) {
      supabase
        .from('fare_settings')
        .select('giroback_per_km_cents')
        .single()
        .then(({ data }) => {
          if (data) {
            giroRate = data.giroback_per_km_cents;
            setRate(giroRate);
          }
        });
    }
    return () => clearInterval(t);
  }, []);

  const pickupMin = Math.max(1, Math.round((Number(ride.pickup_km) / 25) * 60));
  const giro =
    ride.giroback_estimate_cents != null
      ? Number(ride.giroback_estimate_cents)
      : rate != null
        ? Math.round(Number(ride.distance_km) * rate)
        : 0;
  // quanto fica com o motorista: tarifa − comissão + Giro-Back
  const net = ride.commission_cents != null ? Number(ride.fare_cents) - Number(ride.commission_cents) + (GIROBACK_VISIVEL ? giro : 0) : null;
  const catLabel = (ride.category_name ?? 'VELO Carro').toUpperCase();
  const left = Math.max(0, Math.ceil(SECONDS - elapsed / 1000));
  const width = `${Math.max(0, 100 - (elapsed / (SECONDS * 1000)) * 100)}%` as const;

  // Pacote 42: R$/km e R$/h sobre o que o motorista recebe (tempo total = buscar + viagem)
  const gain = net ?? Number(ride.fare_cents);
  const totalKm = Number(ride.distance_km) + Number(ride.pickup_km ?? 0);
  const perKm = Number(ride.distance_km) > 0 ? Math.round(gain / Number(ride.distance_km)) : (ride.per_km_cents ?? null);
  const totalMin = pickupMin + Number(ride.est_minutes ?? 0);
  const perHour = totalMin > 0 ? Math.round((gain / totalMin) * 60) : null;
  const { profitKmCents, profitHourCents } = getSettings();
  const score = (perKm != null && perKm >= profitKmCents ? 1 : 0) + (perHour != null && perHour >= profitHourCents ? 1 : 0);
  const level = score === 2 ? PROFIT.otima : score === 1 ? PROFIT.media : PROFIT.baixa;
  const risk = useRiskAreas(ride);
  // dinheiro e cartão: o motorista recebe na mão (tag âmbar); Pix: verde
  const isCash = ride.payment_method === 'cash' || ride.payment_method === 'card';
  const payIcon = ride.payment_method === 'card' ? 'card-outline' : ride.payment_method === 'cash' ? 'cash-outline' : 'qr-code-outline';
  const rating = ride.passenger_rating != null ? Number(ride.passenger_rating).toFixed(2).replace('.', ',') : null;
  const rides = ride.passenger_rides != null ? Number(ride.passenger_rides) : null;
  const km = (v: number) => (v < 1 ? `${Math.round(v * 1000)} m` : `${v.toFixed(1).replace('.', ',')} km`);

  return (
    <View style={styles.card} accessibilityLiveRegion="assertive">
      {/* Pacote 42: chamada em destaque verde */}
      <View pointerEvents="none" style={styles.greenGlow} />
      <View style={styles.track}>
        <View style={[styles.fill, { width, backgroundColor: left <= 5 ? colors.dangerBright : colors.brandBright }]} />
      </View>

      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={6}>
          <View style={[styles.tag, { backgroundColor: isCash ? colors.ctaDark : colors.brandDark }]}>
            <Ionicons name={payIcon} size={13} color={isCash ? colors.amber : colors.brandBright} />
            <T style={[styles.tagText, { color: isCash ? colors.amber : colors.brandBright }]}>{paymentLabel[ride.payment_method]}</T>
          </View>
          <View style={styles.tag}>
            <T style={styles.tagText}>{catLabel}</T>
          </View>
        </Row>
        <View accessible accessibilityLabel={`${left} segundos para aceitar`} style={styles.timer}>
          <T style={{ color: left <= 5 ? colors.dangerBright : '#FFFFFF', fontFamily: fonts.bold, fontSize: 15, fontVariant: ['tabular-nums'] }}>{left}s</T>
        </View>
      </Row>

      <View>
        {net != null && <T style={styles.dim}>Você recebe</T>}
        <Row gap={10} style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <T style={styles.price}>{money(net ?? ride.fare_cents)}</T>
          <View style={[styles.level, { backgroundColor: level.bg }]} accessibilityLabel={`Rentabilidade ${level.label}`}>
            <Ionicons name={level.icon} size={13} color={level.fg} />
            <T style={{ color: level.fg, fontFamily: fonts.bold, fontSize: 12.5 }}>{level.label}</T>
          </View>
        </Row>
        <Row gap={8} style={{ marginTop: 6 }}>
          {perKm != null && (
            <View style={styles.metric} accessibilityLabel={`${money(perKm)} por quilômetro`}>
              <T style={styles.metricVal}>{money(perKm)}</T>
              <T style={styles.metricLbl}>por km</T>
            </View>
          )}
          {perHour != null && (
            <View style={styles.metric} accessibilityLabel={`${money(perHour)} por hora`}>
              <T style={styles.metricVal}>{money(perHour)}</T>
              <T style={styles.metricLbl}>por hora</T>
            </View>
          )}
          <View style={styles.metric}>
            <T style={styles.metricVal}>{km(totalKm)}</T>
            <T style={styles.metricLbl}>{totalMin} min no total</T>
          </View>
        </Row>
        <Row gap={6} style={{ flexWrap: 'wrap', marginTop: 2 }}>
          {/* Correção 19/12 (pedido do Riccardo, padrão Uber/99): a oferta não
              mostra o valor que o passageiro paga — só o ganho do motorista.
              A dinâmica aparece com valor e motivos; já está no ganho. */}
          {Number(ride.surge_cents ?? 0) > 0 && (
            <T style={[styles.dim, { color: colors.amber, fontFamily: fonts.semibold }]}>
              ⚡ Dinâmica +{money(Number(ride.surge_cents))} incluída no seu ganho
              {dynReasons.length ? ` · ${dynReasons.join(' · ')}` : ''}
            </T>
          )}
          {GIROBACK_VISIVEL && giro > 0 && <T style={[styles.dim, { color: colors.brandBright, fontFamily: fonts.semibold }]}>· +{money(giro)} Giro-Back</T>}
        </Row>
        {/* Pacote 40: linha própria (antes começava com um "·" solto ao quebrar a linha) */}
        {Number(ride.coin_used_cents ?? 0) > 0 && (
          <T style={[styles.dim, { color: colors.brandBright, fontFamily: fonts.semibold }]}>
            {money(Number(ride.coin_used_cents))} pagos em Velo Coin entram no seu acerto
          </T>
        )}
      </View>

      {(rating || rides != null) && (
        <Row gap={8} style={styles.passenger}>
          <Ionicons name="person-circle-outline" size={18} color={colors.darkMuted} />
          {rating && (
            <T style={styles.light}>
              <Ionicons name="star" size={12} color={colors.star} /> {rating}
            </T>
          )}
          {rides != null && <T style={styles.light}>· {rides === 0 ? 'Primeira corrida na VELO' : `${rides} ${rides === 1 ? 'corrida' : 'corridas'}`}</T>}
        </Row>
      )}

      {risk && (
        <Row gap={8} style={[styles.risk, risk.level === 'alto' && { backgroundColor: 'rgba(240,68,56,0.18)', borderColor: colors.dangerBright }]}>
          <Ionicons name="warning" size={16} color={risk.level === 'alto' ? colors.dangerBright : colors.amber} />
          <T style={{ flex: 1, color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 13 }}>
            Área de risco {risk.where}: {risk.name}
          </T>
        </Row>
      )}

      {ride.on_my_way && (
        <Row gap={6} style={styles.onWay}>
          <Ionicons name="flag-outline" size={15} color={colors.brandBright} />
          <T style={[styles.light, { color: colors.brandBright }]}>No caminho do seu destino</T>
        </Row>
      )}

      <View style={{ gap: 10 }}>
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <View style={[styles.dot, { backgroundColor: colors.brandBright }]} />
          <View style={{ flex: 1 }}>
            <T style={styles.leg}>
              {pickupMin} min ({km(Number(ride.pickup_km))}) até o passageiro
            </T>
            {/* Correção 19/12: bairro e cidade em destaque, como na Uber/99 */}
            {areaOf(ride.origin_address) && <T style={styles.area} numberOfLines={1}>{areaOf(ride.origin_address)}</T>}
            <T style={styles.addr} numberOfLines={2}>{shortAddress(ride.origin_address)}</T>
          </View>
        </Row>
        {(ride.stops?.length ?? 0) > 0 && (
          <Row gap={10} style={{ alignItems: 'flex-start' }}>
            <Ionicons name="git-commit-outline" size={14} color={colors.darkMuted} style={{ marginTop: 2 }} />
            <T style={[styles.addr, { flex: 1 }]} numberOfLines={1}>
              {ride.stops!.length === 1 ? '1 parada' : `${ride.stops!.length} paradas`}: {ride.stops!.map((p) => shortAddress(p.address)).join(' · ')}
            </T>
          </Row>
        )}
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <View style={[styles.dot, { backgroundColor: colors.darkText, borderRadius: 2 }]} />
          <View style={{ flex: 1 }}>
            <T style={styles.leg}>
              {ride.est_minutes} min ({km(Number(ride.distance_km))}) de viagem
            </T>
            {/* Correção 19/12: bairro e cidade em destaque, como na Uber/99 */}
            {areaOf(ride.dest_address) && <T style={styles.area} numberOfLines={1}>{areaOf(ride.dest_address)}</T>}
            <T style={styles.addr} numberOfLines={2}>{shortAddress(ride.dest_address)}</T>
          </View>
        </Row>
      </View>

      <Row>
        <Pressable onPress={onIgnore} accessibilityRole="button" accessibilityLabel="Recusar corrida" style={styles.reject}>
          <Ionicons name="close" size={22} color="#FFFFFF" />
        </Pressable>
        <Button title="Aceitar corrida" icon="checkmark" onPress={onAccept} loading={busy} style={{ flex: 1 }} />
      </Row>
      {more > 0 && (
        <T style={[styles.dim, { textAlign: 'center' }]}>
          + {more} {more === 1 ? 'outra chamada' : 'outras chamadas'} na fila
        </T>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.darkCard,
    borderRadius: radius.lg,
    padding: 16,
    gap: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.brandBright,
    boxShadow: '0 0 0 3px rgba(23,211,134,0.18), 0 8px 24px rgba(23,211,134,0.25)',
  },
  greenGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 120,
    backgroundImage: 'linear-gradient(180deg, rgba(23,211,134,0.22) 0%, rgba(23,211,134,0) 100%)',
  },
  level: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 6 },
  metric: { flex: 1, backgroundColor: colors.darkSurface, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 10 },
  metricVal: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 15, fontVariant: ['tabular-nums'] },
  metricLbl: { color: colors.darkMuted, fontSize: 11.5 },
  risk: { borderRadius: radius.md, padding: 10, borderWidth: 1, borderColor: colors.amber, backgroundColor: 'rgba(245,165,36,0.15)' },
  track: { position: 'absolute', top: 0, left: 0, right: 0, height: 4, backgroundColor: colors.darkSurface },
  fill: { height: 4 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.darkSurface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  tagText: { color: colors.darkText, fontFamily: fonts.semibold, fontSize: 12 },
  timer: { minWidth: 40, height: 30, borderRadius: 15, backgroundColor: colors.darkSurface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  price: { fontFamily: fonts.display, fontSize: 40, lineHeight: 46, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  perKm: { backgroundColor: colors.brandDark, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 8 },
  dim: { color: colors.darkMuted, fontSize: 13 },
  light: { color: colors.darkText, fontSize: 14, fontFamily: fonts.medium },
  passenger: { alignItems: 'center', backgroundColor: colors.darkPanel, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  onWay: { alignItems: 'center', backgroundColor: colors.brandDark, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  leg: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 15 },
  addr: { color: colors.darkMuted, fontSize: 13, lineHeight: 18 },
  area: { color: colors.darkText, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20 },
  reject: { width: 56, minHeight: 56, borderRadius: radius.md, backgroundColor: colors.darkSurface, alignItems: 'center', justifyContent: 'center' },
});
