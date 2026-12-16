import { GIROBACK_VISIVEL } from '@/lib/features';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';

import { Badge, Icon, Route, Row, Screen, T, colors, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateTime, money, paymentLabel, shortAddress, statusLabel } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Ride, RideStatus } from '@/lib/types';

const tone: Record<RideStatus, 'brand' | 'danger' | 'info' | 'neutral'> = {
  completed: 'brand',
  cancelled: 'danger',
  requested: 'neutral',
  accepted: 'info',
  arriving: 'info',
  in_progress: 'info',
};

export default function History() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);

  async function fetchRides(): Promise<Ride[]> {
    if (!uid) return [];
    const { data } = await supabase
      .from('rides')
      .select('*')
      .or(`passenger_id.eq.${uid},driver_id.eq.${uid}`)
      .order('created_at', { ascending: false })
      .limit(50);
    return (data as Ride[]) ?? [];
  }

  function load() {
    setLoading(true);
    fetchRides().then((r) => {
      setRides(r);
      setLoading(false);
    });
  }

  useEffect(() => {
    fetchRides().then((r) => {
      setRides(r);
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  const isDriver = (r: Ride) => r.driver_id === uid;

  return (
    <Screen edges={['bottom']}>
      <FlatList
        data={rides}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.brand} colors={[colors.brand]} />}
        ListEmptyComponent={
          loading ? undefined : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 80 }}>
              <Icon name="car-sport-outline" size={48} color={colors.border} />
              <T v="h2">Nenhuma corrida ainda</T>
              <T v="caption">Suas corridas vão aparecer aqui.</T>
            </View>
          )
        }
        renderItem={({ item }) => (
          // Pacote 48: tocar no card abre o detalhe (recibo) da corrida
          <Pressable
            onPress={() => router.push({ pathname: '/corrida/[id]', params: { id: item.id } })}
            accessibilityRole="button"
            accessibilityLabel={`Corrida de ${dateTime(item.created_at)}, ${statusLabel[item.status]}. Toque para ver os detalhes`}
            style={({ pressed }) => ({
              opacity: pressed ? 0.85 : 1,
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 16,
              gap: 12,
            })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Badge label={statusLabel[item.status]} tone={tone[item.status]} />
              <T v="caption">{dateTime(item.created_at)}</T>
            </Row>
            <Route from={shortAddress(item.origin_address)} to={shortAddress(item.dest_address)} />
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="caption">
                {Number(item.distance_km).toFixed(1)} km · {paymentLabel[item.payment_method]}
                {GIROBACK_VISIVEL && isDriver(item) && item.giroback_cents > 0 ? `  ·  Giro-Back +${money(item.giroback_cents)}` : ''}
              </T>
              <View style={{ alignItems: 'flex-end' }}>
                <T v="money" style={{ fontSize: 20 }}>
                  {money(
                    item.status === 'completed'
                      ? isDriver(item)
                        ? item.fare_cents - item.commission_cents
                        : item.fare_cents - Number(item.coin_used_cents ?? 0)
                      : item.fare_cents,
                  )}
                </T>
                <Row gap={2}>
                  <T v="caption" style={{ fontSize: 12 }}>
                    {item.status === 'completed' ? (isDriver(item) ? 'você recebeu' : 'total pago') : 'detalhes'}
                  </T>
                  <Icon name="chevron-forward" size={13} color={colors.muted} />
                </Row>
              </View>
            </Row>
          </Pressable>
        )}
      />
    </Screen>
  );
}
