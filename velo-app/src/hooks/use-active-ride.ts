import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { supabase } from '@/lib/supabase';
import type { ActiveRide, Ride } from '@/lib/types';

/**
 * Corrida ativa do usuário logado, atualizada em tempo real.
 * - Aviso em tempo real quando o status muda (canal privado do usuário, Velo 15)
 *   + verificação a cada 60 s (caso o tempo real caia).
 * - Quando a corrida termina, expõe `finishedRide` para a tela de avaliação.
 */
export function useActiveRide(userId: string | undefined, role: 'passenger' | 'driver') {
  const [ride, setRide] = useState<ActiveRide | null>(null);
  const [finishedRide, setFinishedRide] = useState<Ride | null>(null);
  const [loading, setLoading] = useState(true);
  const lastRideId = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc('get_active_ride');
    if (error) return;
    const current = (data as ActiveRide | null) ?? null;

    if (!current && lastRideId.current) {
      // a corrida que acompanhávamos acabou: descobre como terminou
      const { data: last } = await supabase
        .from('rides')
        .select('*')
        .eq('id', lastRideId.current)
        .single();
      if (last && (last as Ride).status === 'completed') setFinishedRide(last as Ride);
    }
    lastRideId.current = current?.id ?? null;
    setRide(current);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!userId) return;
    refresh();
    // Velo 15: o banco avisa no canal privado "u:<id>" só quando o status muda
    // (o taxímetro não gera mais mensagens). O app busca a corrida uma vez.
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let closed = false;
    (async () => {
      try {
        await supabase.realtime.setAuth();
      } catch {
        // sem sessão no momento: a consulta de reserva cobre
      }
      if (closed) return;
      channel = supabase
        .channel(`u:${userId}`, { config: { private: true } })
        .on('broadcast', { event: 'ride' }, () => refresh())
        // posição do carro durante a corrida (Velo 16), só para o passageiro
        .on('broadcast', { event: 'driver_pos' }, ({ payload }) => {
          const d = payload as { lat?: number; lng?: number };
          if (d?.lat == null || d?.lng == null) return;
          setRide((r) => (r?.driver ? { ...r, driver: { ...r.driver, lat: d.lat!, lng: d.lng! } } : r));
        })
        .subscribe();
    })();
    // push da corrida (aceita, chegou, cancelada...) e volta do app para a frente
    // também atualizam na hora, mesmo antes do Velo 15 ser aplicado
    const push = Notifications.addNotificationReceivedListener((n) => {
      if ((n.request.content.data as { rideId?: string; ride_id?: string } | undefined)?.rideId ||
          (n.request.content.data as { ride_id?: string } | undefined)?.ride_id) refresh();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') refresh();
    });
    // reserva caso o tempo real caia (antes 15 s)
    const timer = setInterval(refresh, 60000);
    return () => {
      closed = true;
      if (channel) supabase.removeChannel(channel);
      push.remove();
      app.remove();
      clearInterval(timer);
    };
  }, [userId, refresh]);

  return { ride, loading, refresh, finishedRide, clearFinished: () => setFinishedRide(null) };
}
