import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  UserLocation,
  type CameraRef,
  type LngLat,
} from '@maplibre/maplibre-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { TrafficLightIcon } from './nav-banner';
import { T, colors, fonts } from './ui';
import { reportMeta, type RoadReport } from '@/lib/road-reports';
import { resolveMapLook } from '@/lib/settings';

type Point = { lat: number; lng: number; heading?: number | null } | null | undefined;

const NATAL: LngLat = [-35.211, -5.7945];

// Mapas do OpenStreetMap servidos pelo OpenFreeMap: grátis, sem chave e sem limite.
// Para trocar de provedor (MapTiler, Stadia, Google no futuro) basta mudar estes endereços.
const STYLES = {
  velo: 'https://tiles.openfreemap.org/styles/positron', // claro e limpo, como Uber/99
  padrao: 'https://tiles.openfreemap.org/styles/liberty', // colorido, com mais pontos
  // noturno azulado (fundo #45516E): o 'dark' antigo era quase preto e escondia as ruas
  noite: 'https://tiles.openfreemap.org/styles/fiord',
} as const;

// 'satelite' ficou de fora: não há imagem de satélite gratuita; cai no visual VELO.
export type MapLook = 'auto' | 'velo' | 'noite' | 'padrao' | 'satelite';

/** Cor da zona pelo valor: amarelo → laranja → vermelho → vermelho-escuro (escala de calor VELO). */
function surgeColor(cents: number) {
  if (cents >= 450) return { fill: 'rgba(122,31,31,0.25)', stroke: 'rgba(122,31,31,0.6)', pill: '#7A1F1F' };
  if (cents >= 300) return { fill: 'rgba(220,38,38,0.20)', stroke: 'rgba(220,38,38,0.5)', pill: '#DC2626' };
  if (cents >= 150) return { fill: 'rgba(249,115,22,0.20)', stroke: 'rgba(249,115,22,0.5)', pill: '#EA580C' };
  return { fill: 'rgba(250,204,21,0.24)', stroke: 'rgba(202,138,4,0.5)', pill: '#CA8A04' };
}

/** Círculo em metros como polígono (o MapLibre desenha áreas assim). */
function circle(lat: number, lng: number, meters: number, props: Record<string, unknown>): GeoJSON.Feature {
  const pts: [number, number][] = [];
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    pts.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [pts] } };
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

/* ---------------- carros por perto andando (Pacote 53) ----------------
 * O servidor devolve só lat/lng/categoria (sem identidade, posição
 * arredondada) a cada ~30 s. Antes o marcador tinha chave com a
 * própria lat/lng: a cada atualização ele remontava em outro lugar
 * (teleporte) e, com 28 px renderizado ANTES do pin de embarque,
 * sumia embaixo do pin quando o carro estava no mesmo ponto do
 * passageiro. Agora cada carro ganha uma chave estável no cliente
 * (casamento por proximidade + categoria entre uma atualização e a
 * seguinte) e desliza em linha reta da posição anterior para a nova
 * ao longo do intervalo de atualização — andando, sem polling curto.
 * Carro que sai da lista (offline/posição velha) some na hora: sem
 * carro fantasma. */
export type NearbyCarPoint = { lat: number; lng: number; category: string };
type DisplayCar = { key: string; lat: number; lng: number; category: string };
type CarAnim = {
  key: string;
  category: string;
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  start: number;
  duration: number;
};
const CAR_ANIM_MS = 28000; // ~o intervalo de atualização (30 s) da tela do passageiro
const CAR_TICK_MS = 100;
const MAX_NEAR_CARS = 30; // o servidor já ordena do mais perto para o mais longe
/** distância aproximada em metros (suficiente para casar/enquadrar) */
function approxMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const dLat = (aLat - bLat) * 111320;
  const dLng = (aLng - bLng) * 111320 * Math.cos((aLat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}
function useAnimatedCars(cars: NearbyCarPoint[] | null | undefined): DisplayCar[] {
  const [displayed, setDisplayed] = useState<DisplayCar[]>([]);
  const displayedRef = useRef<DisplayCar[]>([]);
  const animsRef = useRef<CarAnim[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const counterRef = useRef(0);

  useEffect(() => {
    const paint = () => {
      const now = Date.now();
      const next = animsRef.current.map((a) => {
        const t = a.duration > 0 ? Math.min(1, (now - a.start) / a.duration) : 1;
        return {
          key: a.key,
          category: a.category,
          lat: a.fromLat + (a.toLat - a.fromLat) * t,
          lng: a.fromLng + (a.toLng - a.fromLng) * t,
        };
      });
      displayedRef.current = next;
      setDisplayed(next);
      if (animsRef.current.every((a) => now - a.start >= a.duration) && timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
    const targets = (cars ?? []).slice(0, MAX_NEAR_CARS);
    if (!targets.length) {
      // lista vazia/erro no servidor: limpa já, sem carro fantasma
      animsRef.current = [];
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      paint(); // sem animações: publica a lista vazia
      return;
    }
    const now = Date.now();
    const pool = [...displayedRef.current];
    // (sem `new Map`: Map aqui é o componente do MapLibre)
    const prevAnims: Record<string, CarAnim> = {};
    animsRef.current.forEach((a) => { prevAnims[a.key] = a; });
    animsRef.current = targets.map((target) => {
      // casa com o carro exibido mais perto da mesma categoria
      // (até ~2 km em 30 s); sem par, é carro novo e aparece no lugar
      let bestIdx = -1;
      let bestDist = Infinity;
      pool.forEach((c, i) => {
        if (c.category !== target.category) return;
        const dist = approxMeters(c.lat, c.lng, target.lat, target.lng);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      });
      if (bestIdx < 0 || bestDist > 2000) {
        counterRef.current += 1;
        return {
          key: `near-${counterRef.current}`,
          category: target.category,
          fromLat: target.lat,
          fromLng: target.lng,
          toLat: target.lat,
          toLng: target.lng,
          start: now,
          duration: 0,
        };
      }
      const [matched] = pool.splice(bestIdx, 1);
      const prev = prevAnims[matched.key];
      // mesma posição de destino da atualização anterior (carro
      // parado ou lista repetida): mantém a animação em curso em vez
      // de recomeçar o deslize e desacelerar o carro à toa
      if (prev && prev.toLat === target.lat && prev.toLng === target.lng) return prev;
      return {
        key: matched.key,
        category: target.category,
        fromLat: matched.lat,
        fromLng: matched.lng,
        toLat: target.lat,
        toLng: target.lng,
        start: now,
        // deslocamento menor que o arredondamento da posição (~11 m)
        // não vira deslize: o carro está parado
        duration: bestDist < 20 ? 0 : CAR_ANIM_MS,
      };
    });
    paint();
    if (!timerRef.current && animsRef.current.some((a) => a.duration > 0)) {
      timerRef.current = setInterval(paint, CAR_TICK_MS);
    }
  }, [cars]);

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
    },
    [],
  );
  return displayed;
}

/**
 * Carro do motorista da corrida andando (Pacote 53): a posição chega
 * ao passageiro a cada ~10 s (broadcast driver_pos) e o marcador
 * teleportava de um ponto ao outro. Agora desliza da posição exibida
 * para a nova ao longo do intervalo medido entre atualizações
 * (limitado a 0,8–10 s), então o passageiro vê o carro se
 * aproximando do embarque/destino. Salto grande (GPS religando,
 * primeira posição) aparece direto no lugar, sem deslize falso.
 */
function useAnimatedDriver(driver: Point): { lat: number; lng: number } | null {
  const [displayed, setDisplayed] = useState<{ lat: number; lng: number } | null>(null);
  const displayedRef = useRef<{ lat: number; lng: number } | null>(null);
  const animRef = useRef<CarAnim | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastTargetAtRef = useRef(0);
  const lat = driver?.lat;
  const lng = driver?.lng;

  useEffect(() => {
    const show = (v: { lat: number; lng: number } | null) => {
      displayedRef.current = v;
      setDisplayed(v);
    };
    if (lat == null || lng == null) {
      animRef.current = null;
      show(null);
      return;
    }
    const now = Date.now();
    const current = displayedRef.current;
    const jump = current ? approxMeters(current.lat, current.lng, lat, lng) : Infinity;
    const sinceLast = lastTargetAtRef.current ? now - lastTargetAtRef.current : 0;
    lastTargetAtRef.current = now;
    animRef.current = {
      key: 'driver',
      category: 'driver',
      fromLat: current && jump <= 2000 ? current.lat : lat,
      fromLng: current && jump <= 2000 ? current.lng : lng,
      toLat: lat,
      toLng: lng,
      start: now,
      duration: !current || jump > 2000 || jump < 5 ? 0 : Math.min(10000, Math.max(800, sinceLast)),
    };
    const paint = () => {
      const a = animRef.current;
      if (!a) return;
      const t = a.duration > 0 ? Math.min(1, (Date.now() - a.start) / a.duration) : 1;
      const next = { lat: a.fromLat + (a.toLat - a.fromLat) * t, lng: a.fromLng + (a.toLng - a.fromLng) * t };
      displayedRef.current = next;
      setDisplayed(next);
      if (t >= 1 && timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
    paint();
    if (!timerRef.current && animRef.current.duration > 0) {
      timerRef.current = setInterval(paint, CAR_TICK_MS);
    }
  }, [lat, lng]);

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
    },
    [],
  );
  return displayed;
}

/**
 * Radar de chamadas: ondas suaves saindo do motorista enquanto procura corrida.
 * Ciclo de 6 s, 2 ondas, raio máximo de ~350 m (proporcional à tela no zoom normal).
 */
const RADAR_STEPS = 60; // 60 passos x 100 ms = 6 s por onda
function RadarRings({ lat, lng }: { lat: number; lng: number }) {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setPhase((p) => (p + 1) % RADAR_STEPS), 100);
    return () => clearInterval(t);
  }, []);
  const data = fc(
    [0, RADAR_STEPS / 2].map((off) => {
      const t = ((phase + off) % RADAR_STEPS) / RADAR_STEPS;
      const k = 1 - (1 - t) ** 2; // desacelera no fim (mais suave)
      const fade = 1 - t;
      return circle(lat, lng, 30 + 320 * k, {
        fill: `rgba(0,205,149,${(0.08 * fade).toFixed(3)})`,
        line: `rgba(0,205,149,${(0.45 * fade).toFixed(3)})`,
      });
    }),
  );
  return (
    <GeoJSONSource id="radar" data={data}>
      <Layer id="radar-fill" type="fill" style={{ fillColor: ['get', 'fill'] }} />
      <Layer id="radar-line" type="line" style={{ lineColor: ['get', 'line'], lineWidth: 1.5 }} />
    </GeoJSONSource>
  );
}

/**
 * Mapa com até 3 marcadores: embarque (verde), destino (quadrado preto) e motorista (carro).
 * Ajusta o zoom para mostrar todos. `bottomInset` reserva espaço para o painel inferior.
 * `route`: rota real pelas ruas. `signals`: semáforos sobre a rota.
 * `follow`: câmera acompanha o motorista, inclinada, como num navegador.
 */
export function RideMap({
  origin,
  destination,
  driver,
  onLongPress,
  bottomInset = 0,
  topInset = 0,
  route,
  signals,
  follow = false,
  cars,
  heat,
  look = 'velo',
  radar,
  requests,
  surge,
  reports,
  onReportPress,
  stops,
  pickerCenter,
  onCenterChange,
  centerSignal = 0,
  centerPoint,
  onCenterMoveStart,
}: {
  origin?: Point;
  destination?: Point;
  driver?: Point;
  onLongPress?: (p: { lat: number; lng: number }) => void;
  bottomInset?: number;
  topInset?: number;
  route?: { lat: number; lng: number }[] | null;
  signals?: { lat: number; lng: number }[] | null;
  follow?: boolean;
  /** carros livres por perto (mapa do passageiro), andando entre atualizações */
  cars?: NearbyCarPoint[] | null;
  /** mapa de calor de pedidos (motorista) */
  heat?: { lat: number; lng: number; weight: number }[] | null;
  /** visual escolhido nas configurações */
  look?: MapLook;
  /** camada de trânsito: só existe no Google Maps; ignorada no MapLibre */
  traffic?: boolean;
  /** centro do radar de chamadas (motorista online procurando) */
  radar?: Point;
  /** pontos de embarque de pedidos abertos na região */
  requests?: { lat: number; lng: number }[] | null;
  /** dinâmica: zonas com valor adicional e pessoas procurando */
  surge?: { lat: number; lng: number; radius_km: number; amount_cents: number; people: number; label: string | null }[] | null;
  /** avisos de motoristas (trânsito, polícia, acidente...) — Velo 21 */
  reports?: RoadReport[] | null;
  onReportPress?: (r: RoadReport) => void;
  /** paradas da viagem (Velo 23) */
  stops?: { lat: number; lng: number }[] | null;
  /** Pacote 53: modo "selecionar no mapa" — centro inicial do mapa
   *  arrastável (o pino fixo no centro é desenhado por quem chama);
   *  nesse modo a câmera NÃO reenquadra sozinha */
  pickerCenter?: Point;
  /** centro do mapa quando ele para de se mover (soltou o arrasto) */
  onCenterChange?: (p: { lat: number; lng: number }) => void;
  /** Pacote 57: botão centralizar — cada toque sobe o sinal e a
   *  câmera volta para centerPoint (ou motorista/embarque) */
  centerSignal?: number;
  centerPoint?: Point;
  /** Pacote 58: o dedo começou a arrastar o mapa no modo selecionar (o pino sobe) */
  onCenterMoveStart?: () => void;
}) {
  const camera = useRef<CameraRef>(null);
  const [ready, setReady] = useState(false);
  // Pacote 62 (Bug 1): a vista inicial é calculada uma vez só. Um objeto
  // novo a cada render podia virar movimento de câmera.
  const [initialView] = useState(() =>
    pickerCenter
      ? { center: [pickerCenter.lng, pickerCenter.lat] as [number, number], zoom: 17 }
      : { center: (origin ? [origin.lng, origin.lat] : NATAL) as [number, number], zoom: 13 },
  );
  const toLngLat = (p: Point): LngLat | null => (p ? [p.lng, p.lat] : null);

  const o = toLngLat(origin);
  const d = toLngLat(destination);
  const m = toLngLat(driver);
  // Pacote 53: carros por perto com posição interpolada (andando)
  const animatedCars = useAnimatedCars(cars);
  // Pacote 53: carro do motorista da corrida deslizando entre as
  // posições recebidas (o enquadramento segue usando a posição real)
  const animatedDriver = useAnimatedDriver(driver);
  // enquadramento da home com os carros: calculado uma vez (quando os
  // carros aparecem), para a atualização de 30 s não puxar a câmera
  // de volta se o passageiro arrastou o mapa
  const homeFrameRef = useRef<{ key: string; bounds: [number, number, number, number] } | null>(null);
  const lastHomeFitRef = useRef<string | null>(null);
  const lastFitRef = useRef<string | null>(null);
  const heading = driver?.heading;
  // modo automático: confere a hora a cada 5 min para trocar claro/noturno sozinho
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (look !== 'auto') return;
    const t = setInterval(() => setClock(Date.now()), 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [look]);
  const resolved = look === 'auto' || look == null ? resolveMapLook('auto', new Date(clock)) : look;
  const styleUrl = resolved === 'noite' ? STYLES.noite : resolved === 'padrao' ? STYLES.padrao : STYLES.velo;

  const line = useMemo(() => (route ?? []).map((p) => [p.lng, p.lat] as LngLat), [route]);

  // Pacote 51: NUNCA linha reta. Enquanto a rota real pelas ruas não chega,
  // o mapa mostra só os marcadores.
  const routeData = useMemo(() => {
    if (line.length > 1) return fc([{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }]);
    return null;
  }, [line]);

  const areas = useMemo(() => {
    const maxHeat = Math.max(1, ...(heat ?? []).map((h) => h.weight));
    return fc([
      ...(heat ?? []).map((h) => {
        const k = h.weight / maxHeat;
        return circle(h.lat, h.lng, 260 + 140 * k, {
          fill: `rgba(255,${Math.round(150 - 110 * k)},0,${(0.16 + 0.34 * k).toFixed(2)})`,
          line: 'rgba(255,90,0,0)',
        });
      }),
      ...(surge ?? []).map((z) => {
        const c = surgeColor(z.amount_cents);
        return circle(z.lat, z.lng, Number(z.radius_km) * 1000, { fill: c.fill, line: c.stroke });
      }),
    ]);
  }, [heat, surge]);

  // modo navegação: câmera atrás do carro
  useEffect(() => {
    if (!ready || !follow || !m) return;
    camera.current?.easeTo({
      center: m,
      zoom: 17,
      pitch: 45,
      bearing: heading != null && heading >= 0 ? heading : undefined,
      padding: { top: topInset, bottom: bottomInset },
      duration: 800,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, follow, m?.[0], m?.[1], heading]);

  // Pacote 57: centralizar a pedido (botão de mira)
  useEffect(() => {
    if (!ready || !centerSignal) return;
    const target = toLngLat(centerPoint) ?? m ?? o;
    if (!target) return;
    if (pickerCenter) {
      // Pacote 58: no seletor de embarque, volta para a posição e mantém o zoom de rua
      camera.current?.easeTo({ center: target, zoom: 17, duration: 500 });
      return;
    }
    camera.current?.easeTo({
      center: target,
      zoom: follow ? 17 : 15,
      pitch: follow ? 45 : 0,
      bearing: follow && heading != null && heading >= 0 ? heading : 0,
      padding: { top: topInset, bottom: bottomInset },
      duration: 600,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerSignal]);

  // enquadra embarque, destino, motorista e rota
  useEffect(() => {
    // modo selecionar no mapa: quem manda na câmera é o dedo do usuário
    if (!ready || follow || pickerCenter) return;
    const pts = [...(line.length > 1 ? [line[0], line[line.length - 1]] : []), o, d, m].filter(Boolean) as LngLat[];
    if (pts.length > 1) {
      const lngs = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      const bounds: [number, number, number, number] = [
        Math.min(...lngs),
        Math.min(...lats),
        Math.max(...lngs),
        Math.max(...lats),
      ];
      // Pacote 53: a atualização dos carros por perto (30 s) entra nas
      // dependências só para enquadrar a home; aqui ela não pode
      // puxar a câmera de volta se nada do enquadramento mudou
      const fitSig = `${bounds.join(',')}|${bottomInset}|${topInset}`;
      if (lastFitRef.current !== fitSig) {
        lastFitRef.current = fitSig;
        camera.current?.fitBounds(bounds, {
          padding: { top: 140 + topInset, right: 70, bottom: 60 + bottomInset, left: 70 },
          pitch: 0,
          bearing: 0,
          duration: 600,
        });
      }
    } else if (pts.length === 1) {
      // Pacote 53 (home, só embarque): o zoom 15 fixo mostrava ~1 km e
      // o carro livre a 2–15 km (raio de busca) ficava fora da tela —
      // "não vejo carro nenhum". Enquadra o embarque + os carros mais
      // perto (até 4 km, no máximo 5); sem carro nesse raio, zoom 15
      // como antes. O enquadramento é guardado e reusado nas
      // atualizações seguintes (só o respiro da folha de baixo muda),
      // para não arrastar a câmera a cada 30 s.
      const frameKey = `${pts[0][0].toFixed(3)},${pts[0][1].toFixed(3)}`;
      if (!homeFrameRef.current || homeFrameRef.current.key !== frameKey) {
        const near = (cars ?? [])
          .map((c) => ({ c, dist: approxMeters(pts[0][1], pts[0][0], c.lat, c.lng) }))
          .filter((x) => x.dist <= 4000)
          .sort((a, b) => a.dist - b.dist)
          .slice(0, 5)
          .map((x) => x.c);
        if (near.length) {
          const lngs = [pts[0][0], ...near.map((c) => c.lng)];
          const lats = [pts[0][1], ...near.map((c) => c.lat)];
          // vão mínimo: carro colado no embarque não vira zoom de rua
          const minLng = Math.min(...lngs);
          const maxLng = Math.max(...lngs);
          const minLat = Math.min(...lats);
          const maxLat = Math.max(...lats);
          const padLng = Math.max(0, 0.008 - (maxLng - minLng)) / 2;
          const padLat = Math.max(0, 0.006 - (maxLat - minLat)) / 2;
          homeFrameRef.current = {
            key: frameKey,
            bounds: [minLng - padLng, minLat - padLat, maxLng + padLng, maxLat + padLat],
          };
        } else {
          homeFrameRef.current = null;
        }
      }
      if (homeFrameRef.current) {
        // só reenquadra se o enquadramento ou o respiro mudou — a
        // atualização dos carros (30 s) não puxa a câmera de volta
        const fitSig = `${homeFrameRef.current.bounds.join(',')}|${bottomInset}|${topInset}`;
        if (lastHomeFitRef.current !== fitSig) {
          lastHomeFitRef.current = fitSig;
          camera.current?.fitBounds(homeFrameRef.current.bounds, {
            padding: { top: 140 + topInset, right: 60, bottom: 40 + bottomInset, left: 60 },
            pitch: 0,
            bearing: 0,
            duration: 600,
          });
        }
      } else {
        const fitSig = `zoom15|${pts[0].join(',')}|${bottomInset}|${topInset}`;
        if (lastHomeFitRef.current !== fitSig) {
          lastHomeFitRef.current = fitSig;
          camera.current?.easeTo({ center: pts[0], zoom: 15, pitch: 0, bearing: 0, duration: 600 });
        }
      }
    }
    // saiu da home (destino/motorista): o próximo retorno reenquadra
    if (pts.length !== 1) {
      homeFrameRef.current = null;
      lastHomeFitRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, o?.[0], o?.[1], d?.[0], d?.[1], m?.[0], m?.[1], bottomInset, line, follow, cars]);

  return (
    <Map
      style={StyleSheet.absoluteFill}
      mapStyle={styleUrl}
      logo={false}
      // o botão "i" do MapLibre fica oculto; os créditos do OpenStreetMap estão em
      // Menu → Configurações → Créditos do mapa (exigência da licença dos mapas)
      attribution={false}
      compass={false}
      onDidFinishLoadingMap={() => setReady(true)}
      onLongPress={(e) => {
        const [lng, lat] = e.nativeEvent.lngLat;
        onLongPress?.({ lat, lng });
      }}
      onRegionWillChange={(e) => {
        if (pickerCenter && e.nativeEvent.userInteraction) onCenterMoveStart?.();
      }}
      onRegionDidChange={(e) => {
        // só interessa no modo selecionar no mapa: avisa o centro
        // quando o mapa para (soltou o arrasto / fim da inércia)
        if (!pickerCenter || !onCenterChange) return;
        // Pacote 62 (Bug 1): só movimento feito com o dedo. Assentamento
        // e câmera programada (centralizar, enquadrar) também disparam
        // este evento e, sem a guarda, viravam um ciclo de busca de
        // endereço sem ninguém tocar na tela.
        if (!e.nativeEvent.userInteraction) return;
        const [lng, lat] = e.nativeEvent.center;
        onCenterChange({ lat, lng });
      }}>
      <Camera ref={camera} initialViewState={initialView} />
      <UserLocation />

      <GeoJSONSource id="areas" data={areas}>
        <Layer id="areas-fill" type="fill" style={{ fillColor: ['get', 'fill'] }} />
        <Layer id="areas-line" type="line" style={{ lineColor: ['get', 'line'], lineWidth: 1 }} />
      </GeoJSONSource>

      {radar && <RadarRings lat={radar.lat} lng={radar.lng} />}

      {routeData && (
        <GeoJSONSource id="route" data={routeData}>
          <Layer id="route-casing" type="line" style={{ lineColor: '#FFFFFF', lineWidth: 9, lineCap: 'round', lineJoin: 'round' }} />
          <Layer id="route-line" type="line" style={{ lineColor: colors.ink, lineWidth: 5, lineCap: 'round', lineJoin: 'round' }} />
        </GeoJSONSource>
      )}

      {(surge ?? []).map((z) => {
        const c = surgeColor(z.amount_cents);
        return (
          <Marker key={`sl${z.lat},${z.lng}`} id={`sl${z.lat},${z.lng}`} lngLat={[z.lng, z.lat]} anchor="center">
            <View style={[styles.surgePill, { backgroundColor: c.pill }]} accessibilityLabel={z.label ?? 'Dinâmica'}>
              <T style={styles.surgeTxt}>+R$ {(z.amount_cents / 100).toFixed(z.amount_cents % 100 ? 2 : 0).replace('.', ',')}</T>
              {z.people > 0 && (
                <View style={styles.surgePeople}>
                  <Ionicons name="person" size={10} color="#fff" />
                  <T style={[styles.surgeTxt, { fontSize: 11 }]}>{z.people}</T>
                </View>
              )}
              {z.label ? <Ionicons name="star" size={10} color="#fff" /> : null}
            </View>
          </Marker>
        );
      })}
      {(requests ?? []).map((r, i) => (
        <Marker key={`r${i}-${r.lat},${r.lng}`} id={`r${i}`} lngLat={[r.lng, r.lat]} anchor="center">
          <View style={styles.request} accessibilityLabel="Pedido aguardando motorista">
            <Ionicons name="person" size={11} color="#fff" />
          </View>
        </Marker>
      ))}
      {(stops ?? []).map((p, i) => (
        <Marker key={`stop-${i}`} id={`stop-${i}`} lngLat={[p.lng, p.lat]} anchor="center">
          <View style={styles.stopPin} accessibilityLabel={`Parada ${i + 1}`}>
            <T style={styles.stopNum}>{i + 1}</T>
          </View>
        </Marker>
      ))}
      {(reports ?? []).map((r) => {
        const m = reportMeta(r.kind);
        return (
          <Marker key={`rr-${r.id}`} id={`rr-${r.id}`} lngLat={[r.lng, r.lat]} anchor="center">
            <Pressable
              onPress={() => onReportPress?.(r)}
              accessibilityRole="button"
              accessibilityLabel={`Aviso: ${m.label}`}
              style={[styles.report, { backgroundColor: m.color }]}>
              <MaterialCommunityIcons name={m.icon} size={15} color={m.dark ? '#111' : '#fff'} />
            </Pressable>
          </Marker>
        );
      })}
      {(signals ?? []).map((sg) => (
        <Marker key={`${sg.lat},${sg.lng}`} id={`sg${sg.lat},${sg.lng}`} lngLat={[sg.lng, sg.lat]} anchor="center">
          <View accessibilityLabel="Semáforo">
            <TrafficLightIcon size={0.8} />
          </View>
        </Marker>
      ))}
      {o && (
        <Marker id="origem" lngLat={o} anchor="center">
          <View style={[styles.pin, { backgroundColor: colors.brandBright }]} accessibilityLabel="Embarque">
            <View style={styles.pinCore} />
          </View>
        </Marker>
      )}
      {d && (
        <Marker id="destino" lngLat={d} anchor="center">
          <View style={[styles.pin, styles.pinSquare, { backgroundColor: colors.ink }]} accessibilityLabel="Destino">
            <View style={[styles.pinCore, { borderRadius: 1, backgroundColor: '#FFFFFF' }]} />
          </View>
        </Marker>
      )}
      {/* Pacote 53: carros por perto DEPOIS dos pins de embarque/destino
          e bem maiores — antes eram 28 px renderizados antes dos pins e
          sumiam embaixo do pin quando o carro estava no mesmo ponto do
          passageiro. Halo verde + círculo azul-marinho com borda branca
          para enxergar andando em qualquer visual do mapa. */}
      {animatedCars.map((c) => {
        const isMoto = c.category === 'moto' || c.category === 'entrega_moto';
        return (
          <Marker key={c.key} id={c.key} lngLat={[c.lng, c.lat]} anchor="center">
            <View style={styles.nearCarHalo} accessibilityLabel={isMoto ? 'Moto VELO por perto' : 'Carro VELO por perto'}>
              <View style={[styles.nearCar, c.category === 'premium' && { backgroundColor: colors.navyGlow }]}>
                <MaterialCommunityIcons name={isMoto ? 'motorbike' : 'car'} size={23} color="#fff" />
              </View>
            </View>
          </Marker>
        );
      })}
      {animatedDriver && (
        <Marker id="motorista" lngLat={[animatedDriver.lng, animatedDriver.lat]} anchor="center">
          <View style={styles.carHalo} accessibilityLabel="Motorista">
            <View style={styles.car}>
              <MaterialCommunityIcons name="car" size={24} color="#fff" />
            </View>
          </View>
        </Marker>
      )}
    </Map>
  );
}

const styles = StyleSheet.create({
  surgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    elevation: 4,
  },
  surgeTxt: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 13 },
  surgePeople: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 999, paddingHorizontal: 5, paddingVertical: 1 },
  stopPin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopNum: { fontFamily: fonts.bold, fontSize: 12, color: colors.ink, lineHeight: 14 },
  report: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    elevation: 3,
  },
  request: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.cta,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  nearCarHalo: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(23,211,134,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nearCar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    elevation: 5,
  },
  pin: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    elevation: 3,
  },
  pinSquare: { borderRadius: 4 },
  pinCore: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' },
  carHalo: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: 'rgba(23,211,134,0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  car: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.car,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#fff',
    elevation: 5,
  },
});
