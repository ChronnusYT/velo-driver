import * as Speech from 'expo-speech';
import { useEffect, useMemo, useRef, useState } from 'react';

import { speak } from '@/lib/settings';
import { distanceText, fetchRoute, metersBetween, navState, stepText, type LatLng, type RoutePlan } from '@/lib/route';

/** Fala com a voz escolhida nas configurações (o botão de som da navegação manda). */
const say = (text: string) => speak(text, { force: true });

/**
 * Navegação curva a curva até `target`: busca a rota real, acompanha a posição,
 * recalcula se o motorista sair da rota e fala as instruções.
 */
export function useNavigation(target: LatLng | null, position: LatLng | null, voice: boolean) {
  const [plan, setPlan] = useState<{ key: string; plan: RoutePlan } | null>(null);
  const [reroute, setReroute] = useState(0);
  const lastFetch = useRef(0);
  const spoken = useRef<{ key: string; index: number; near: boolean }>({ key: '', index: -1, near: false });

  const targetKey = target ? `${target.lat.toFixed(5)},${target.lng.toFixed(5)}` : '';
  // posição de partida só é lida quando a rota é buscada (não a cada passo)
  const posRef = useRef(position);
  useEffect(() => {
    posRef.current = position;
  }, [position]);
  const hasPosition = position != null;

  useEffect(() => {
    if (!target || !hasPosition || !posRef.current) return;
    let alive = true;
    lastFetch.current = Date.now();
    fetchRoute(posRef.current, target).then((p) => {
      if (alive && p) setPlan({ key: `${targetKey}#${reroute}`, plan: p });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, reroute, hasPosition]);

  const current = plan && plan.key.startsWith(`${targetKey}#`) ? plan.plan : null;
  const nav = useMemo(() => (current && position ? navState(current, position) : null), [current, position]);

  // saiu da rota: recalcula (no máximo a cada 15 s)
  useEffect(() => {
    if (!nav?.offRoute || Date.now() - lastFetch.current < 15000) return;
    const t = setTimeout(() => setReroute((n) => n + 1), 0);
    return () => clearTimeout(t);
  }, [nav?.offRoute]);

  // voz: anuncia cada manobra nova e repete ao chegar perto
  useEffect(() => {
    if (!voice || !nav?.next) return;
    const s = spoken.current;
    const key = plan?.key ?? '';
    const lead = nav.signalsBeforeNext > 0 ? (nav.signalsBeforeNext === 1 ? 'Depois do semáforo, ' : `Depois de ${nav.signalsBeforeNext} semáforos, `) : '';
    if (s.key !== key || s.index !== nav.index) {
      spoken.current = { key, index: nav.index, near: nav.toNext < 150 };
      if (nav.next.type === 'arrive') say(nav.toNext < 150 ? 'Você está chegando' : `Em ${distanceText(nav.toNext)}, você chega ao destino`);
      else say(nav.toNext < 150 ? `${lead}${stepText(nav.next)}` : `Em ${distanceText(nav.toNext)}, ${lead.toLowerCase()}${stepText(nav.next).toLowerCase()}`);
    } else if (!s.near && nav.toNext < 150) {
      spoken.current = { ...s, near: true };
      say(nav.next.type === 'arrive' ? 'Você está chegando' : `${lead}${stepText(nav.next)}`);
    }
  }, [voice, nav, plan?.key]);

  useEffect(() => () => void Speech.stop(), []);

  const arrived = current && position && target ? metersBetween(position, target) < 40 : false;
  return { plan: current, nav, arrived };
}
