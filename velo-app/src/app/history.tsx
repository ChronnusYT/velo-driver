import { GIROBACK_VISIVEL } from '@/lib/features';
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';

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
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 16,
              gap: 12,
            }}>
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
              <T v="money" style={{ fontSize: 20 }}>
                {money(item.fare_cents)}
              </T>
            </Row>
          </View>
        )}
      />
    </Screen>
  );
}
