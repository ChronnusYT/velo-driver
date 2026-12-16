import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import KvStorage from 'expo-sqlite/kv-store';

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
  // Correção A6: sequência de refresh — resposta antiga (realtime/push/poll
  // concorrentes) não pode ressuscitar corrida encerrada nem apagar a atual.
  const seq = useRef(0);
  // Correção A6: corrida concluída ainda não avaliada/reportada fica guardada
  // no aparelho por usuário+papel; fechar o app após finalizar não some com a
  // tela "Recebeu?" (calote) nem com a avaliação.
  const finishedKey = userId ? `velo.finishedRide.${role}.${userId}` : null;

  const persistFinished = useCallback(
    (r: Ride | null) => {
      if (!finishedKey) return;
      try {
        if (r) KvStorage.setItemSync(finishedKey, JSON.stringify(r));
        else KvStorage.removeItemSync(finishedKey);
      } catch {
        // sem armazenamento: vale só nesta sessão
      }
    },
    [finishedKey],
  );

  // restaura a corrida concluída pendente ao abrir o app (ajuste de estado
  // no render quando a chave usuário+papel aparece/muda)
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const [mountedAt] = useState(() => Date.now());
  if (finishedKey && restoredKey !== finishedKey) {
    setRestoredKey(finishedKey);
    try {
      const raw = KvStorage.getItemSync(finishedKey);
      if (raw) {
        const saved = JSON.parse(raw) as Ride;
        // só restaura se for recente (7 dias): pendência velha não trava a tela
        const when = saved.completed_at ? new Date(saved.completed_at).getTime() : 0;
        if (saved.status === 'completed' && mountedAt - when < 7 * 24 * 3600 * 1000) {
          setFinishedRide(saved);
        } else {
          KvStorage.removeItemSync(finishedKey);
        }
      }
    } catch {
      // registro ilegível: ignora
    }
  }

  const refresh = useCallback(async () => {
    const my = ++seq.current;
    const { data, error } = await supabase.rpc('get_active_ride');
    // erro de rede: mantém a corrida que já está na tela (antes retornava em
    // silêncio e a tela ficava com estado velho sem ninguém saber; agora o
    // próximo poll/realtime corrige sem piscar para "sem corrida")
    if (error || my !== seq.current) return;
    const current = (data as ActiveRide | null) ?? null;

    if (!current && lastRideId.current) {
      const endedId = lastRideId.current;
      const { data: last } = await supabase
        .from('rides')
        .select('*')
        .eq('id', endedId)
        .single();
      if (my !== seq.current) return;
      if (last && (last as Ride).status === 'completed') {
        setFinishedRide(last as Ride);
        persistFinished(last as Ride);
      }
    }
    if (my !== seq.current) return;
    lastRideId.current = current?.id ?? null;
    setRide(current);
    setLoading(false);
  }, [persistFinished]);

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

  return {
    ride,
    loading,
    refresh,
    finishedRide,
    clearFinished: () => {
      setFinishedRide(null);
      persistFinished(null);
    },
  };
}
