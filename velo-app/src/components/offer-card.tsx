import { GIROBACK_VISIVEL } from '@/lib/features';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Vibration, View } from 'react-native';

import { money, paymentLabel, shortAddress } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { OpenRide } from '@/lib/types';

import { Button, Row, T, colors, fonts, radius } from './ui';
import { getSettings } from '@/lib/settings';

const SECONDS = 15;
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

  const perKm = ride.per_km_cents ?? (Number(ride.distance_km) > 0 ? Math.round(Number(ride.fare_cents) / Number(ride.distance_km)) : null);
  // dinheiro e cartão: o motorista recebe na mão (tag âmbar); Pix: verde
  const isCash = ride.payment_method === 'cash' || ride.payment_method === 'card';
  const payIcon = ride.payment_method === 'card' ? 'card-outline' : ride.payment_method === 'cash' ? 'cash-outline' : 'qr-code-outline';
  const rating = ride.passenger_rating != null ? Number(ride.passenger_rating).toFixed(2).replace('.', ',') : null;
  const rides = ride.passenger_rides != null ? Number(ride.passenger_rides) : null;
  const km = (v: number) => (v < 1 ? `${Math.round(v * 1000)} m` : `${v.toFixed(1).replace('.', ',')} km`);

  return (
    <View style={styles.card} accessibilityLiveRegion="assertive">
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
          {perKm != null && (
            <View style={styles.perKm} accessibilityLabel={`${money(perKm)} por quilômetro`}>
              <T style={{ color: colors.brandBright, fontFamily: fonts.bold, fontSize: 14 }}>{money(perKm)}/km</T>
            </View>
          )}
        </Row>
        <Row gap={6} style={{ flexWrap: 'wrap', marginTop: 2 }}>
          {net != null && <T style={styles.dim}>Corrida {money(ride.fare_cents)}</T>}
          {Number(ride.surge_cents ?? 0) > 0 && (
            <T style={[styles.dim, { color: colors.amber, fontFamily: fonts.semibold }]}>· ⚡ Dinâmica +{money(Number(ride.surge_cents))}</T>
          )}
          {GIROBACK_VISIVEL && giro > 0 && <T style={[styles.dim, { color: colors.brandBright, fontFamily: fonts.semibold }]}>· +{money(giro)} Giro-Back</T>}
        </Row>
        {/* Pacote 40: linha própria (antes começava com um "·" solto ao quebrar a linha) */}
        {Number(ride.coin_used_cents ?? 0) > 0 && (
          <T style={[styles.dim, { color: colors.brandBright, fontFamily: fonts.semibold }]}>
            Passageiro paga {money(Number(ride.fare_cents) - Number(ride.coin_used_cents))} + {money(Number(ride.coin_used_cents))} em Velo Coin (entra no seu acerto)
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
  card: { backgroundColor: colors.darkCard, borderRadius: radius.lg, padding: 16, gap: 14, overflow: 'hidden' },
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
  reject: { width: 56, minHeight: 56, borderRadius: radius.md, backgroundColor: colors.darkSurface, alignItems: 'center', justifyContent: 'center' },
});
