import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Chip, Icon, Row, T, colors, fonts, radius } from '@/components/ui';
import { money, paymentLabel, shortAddress } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import type { OpenRide } from '@/lib/types';

type Sort = 'perto' | 'valor' | 'km';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'perto', label: 'Mais perto' },
  { key: 'valor', label: 'Maior valor' },
  { key: 'km', label: 'Melhor R$/km' },
];
const km = (v: number) => (v < 1 ? `${Math.round(v * 1000)} m` : `${v.toFixed(1).replace('.', ',')} km`);
const perKmOf = (r: OpenRide) =>
  r.per_km_cents ?? (Number(r.distance_km) > 0 ? Math.round(Number(r.fare_cents) / Number(r.distance_km)) : 0);
const netOf = (r: OpenRide) => (r.commission_cents != null ? Number(r.fare_cents) - Number(r.commission_cents) : Number(r.fare_cents));

/**
 * Solicitações: todas as chamadas abertas por perto, para o motorista escolher.
 * Respeita as preferências (tipos de corrida, dinheiro e destino).
 */
export default function Solicitacoes() {
  const [rides, setRides] = useState<OpenRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<Sort>('perto');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    let { data, error } = await supabase.rpc('list_open_rides_v6');
    if (error) ({ data, error } = await supabase.rpc('list_open_rides_v5'));
    if (error) ({ data } = await supabase.rpc('list_open_rides_v4'));
    setRides((data as OpenRide[] | null) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // com a tela aberta, atualiza a cada 15 s
    const t = setInterval(load, 15000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const sorted = useMemo(() => {
    const list = [...rides];
    if (sort === 'perto') list.sort((a, b) => Number(a.pickup_km) - Number(b.pickup_km));
    if (sort === 'valor') list.sort((a, b) => netOf(b) - netOf(a));
    if (sort === 'km') list.sort((a, b) => perKmOf(b) - perKmOf(a));
    return list;
  }, [rides, sort]);

  async function choose(r: OpenRide) {
    setBusy(r.id);
    const { error } = await supabase.rpc('accept_ride', { p_ride_id: r.id });
    setBusy(null);
    if (error) {
      const msg = errorMessage(error);
      if (msg.includes('DEBITO_LIMITE')) {
        return Alert.alert('Acerto em atraso', msg.replace('DEBITO_LIMITE: ', ''), [
          { text: 'Agora não', style: 'cancel' },
          { text: 'Acertar agora', onPress: () => router.push('/acerto') },
        ]);
      }
      Alert.alert('Corrida indisponível', msg);
      return load();
    }
    router.back();
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        {SORTS.map((s) => (
          <Chip key={s.key} label={s.label} active={sort === s.key} onPress={() => setSort(s.key)} />
        ))}
      </Row>
      <Pressable onPress={() => router.push('/preferencias-chamadas')} style={styles.prefs} accessibilityRole="button">
        <Icon name="options-outline" size={18} color={colors.text} />
        <T style={{ flex: 1, fontFamily: fonts.semibold }}>Preferências e destino</T>
        <Icon name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>

      {!loading && sorted.length === 0 && (
        <View style={styles.empty}>
          <Icon name="radio-outline" size={30} color={colors.muted} />
          <T v="strong">Nenhuma chamada por perto agora</T>
          <T v="caption" style={{ textAlign: 'center' }}>
            Fique online na tela principal. Quando chegar uma chamada, ela aparece aqui e no aviso do celular.
          </T>
        </View>
      )}

      {sorted.map((r) => {
        const isCash = r.payment_method === 'cash' || r.payment_method === 'card';
        const payIcon = r.payment_method === 'card' ? 'card-outline' : r.payment_method === 'cash' ? 'cash-outline' : 'qr-code-outline';
        const pickupMin = Math.max(1, Math.round((Number(r.pickup_km) / 25) * 60));
        return (
          <View key={r.id} style={styles.card}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="caption" style={{ fontFamily: fonts.semibold, color: colors.text }}>{r.category_name ?? 'VELO Carro'}</T>
              <View style={[styles.pay, { backgroundColor: isCash ? colors.warningBg : colors.brandBg }]}>
                <Ionicons name={payIcon} size={12} color={isCash ? colors.warning : colors.brand} />
                <T style={{ fontSize: 12, fontFamily: fonts.semibold, color: isCash ? colors.warning : colors.brand }}>{paymentLabel[r.payment_method]}</T>
              </View>
            </Row>
            <Row gap={8} style={{ alignItems: 'flex-end' }}>
              <T style={styles.price}>{money(netOf(r))}</T>
              <T style={{ color: colors.brand, fontFamily: fonts.bold, marginBottom: 4 }}>{money(perKmOf(r))}/km</T>
            </Row>
            {(r.passenger_rating != null || r.passenger_rides != null) && (
              <T v="caption">
                <Ionicons name="star" size={12} color={colors.warning} /> {Number(r.passenger_rating ?? 5).toFixed(2).replace('.', ',')}
                {r.passenger_rides != null ? ` · ${r.passenger_rides === 0 ? 'primeira corrida' : `${r.passenger_rides} corridas`}` : ''}
                {r.on_my_way ? ' · no caminho do seu destino' : ''}
              </T>
            )}
            <View style={{ gap: 6 }}>
              <Row gap={8} style={{ alignItems: 'flex-start' }}>
                <View style={[styles.dot, { backgroundColor: colors.brandBright }]} />
                <T style={{ flex: 1, fontSize: 14 }} numberOfLines={2}>
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>({pickupMin} min, {km(Number(r.pickup_km))})</T> {shortAddress(r.origin_address)}
                </T>
              </Row>
              <Row gap={8} style={{ alignItems: 'flex-start' }}>
                <View style={[styles.dot, { backgroundColor: colors.ink, borderRadius: 2 }]} />
                <T style={{ flex: 1, fontSize: 14 }} numberOfLines={2}>
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>({r.est_minutes} min, {km(Number(r.distance_km))})</T> {shortAddress(r.dest_address)}
                </T>
              </Row>
              {(r.stops?.length ?? 0) > 0 && (
                <T v="caption">+ {r.stops!.length === 1 ? '1 parada' : `${r.stops!.length} paradas`} no caminho</T>
              )}
            </View>
            <Button title="Escolher" size="md" onPress={() => choose(r)} loading={busy === r.id} disabled={!!busy && busy !== r.id} />
          </View>
        );
      })}

      {sorted.length > 0 && (
        <T v="caption" style={{ textAlign: 'center' }}>
          Isso é tudo por enquanto
        </T>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  prefs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  empty: { alignItems: 'center', gap: 8, padding: 24, borderRadius: radius.lg, backgroundColor: colors.surface, marginTop: 8 },
  card: { gap: 10, padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  pay: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  price: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, color: colors.text },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 6 },
});
