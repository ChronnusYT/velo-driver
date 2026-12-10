import { supabase } from './supabase';

export type LatLng = { lat: number; lng: number };

export interface RouteStep {
  type: string; // depart, turn, new name, continue, roundabout, rotary, merge, fork, end of road, arrive…
  modifier: string | null; // left, right, slight left, sharp right, straight, uturn
  exit: number | null; // saída da rotatória
  name: string;
  distance: number; // metros até a próxima manobra
  lat: number;
  lng: number;
}

export interface RoutePlan {
  distance_m: number;
  duration_s: number;
  path: LatLng[];
  steps: RouteStep[];
  /** semáforos sobre a rota; `along` = metros desde o início da rota */
  signals: (LatLng & { along: number })[];
}

/**
 * Rota real pelas ruas, com instruções e semáforos.
 * 1º tenta a Edge Function geocode (LocationIQ). Se ela falhar ou não estiver
 * atualizada no Supabase, calcula aqui mesmo no celular (OSRM + OpenStreetMap),
 * para nunca cair na linha reta.
 */
export async function fetchRoute(from: LatLng, to: LatLng): Promise<RoutePlan | null> {
  try {
    const { data, error } = await supabase.functions.invoke<RoutePlan>('geocode', { body: { route: { from, to } } });
    if (!error && data?.path?.length) {
      // A função implantada pode ser uma versão antiga que devolve só
      // path/distance_m/duration_s: normaliza steps/signals para nunca
      // chegarem undefined em navState (Pacote 33).
      return {
        distance_m: typeof data.distance_m === 'number' ? data.distance_m : 0,
        duration_s: typeof data.duration_s === 'number' ? data.duration_s : 0,
        path: data.path,
        steps: Array.isArray(data.steps) ? data.steps : [],
        signals: Array.isArray(data.signals) ? data.signals : [],
      };
    }
  } catch {
    // segue para o cálculo local
  }
  return routeOnDevice(from, to);
}

/** Rota passando por paradas: busca cada trecho e junta (Velo 23). */
export async function fetchRouteVia(points: LatLng[]): Promise<RoutePlan | null> {
  if (points.length < 2) return null;
  if (points.length === 2) return fetchRoute(points[0], points[1]);
  const legs = await Promise.all(points.slice(1).map((p, i) => fetchRoute(points[i], p)));
  if (legs.some((l) => !l)) return null;
  let offset = 0;
  const plan: RoutePlan = { distance_m: 0, duration_s: 0, path: [], steps: [], signals: [] };
  for (const l of legs as RoutePlan[]) {
    plan.path.push(...(l.path ?? []));
    plan.steps.push(...(l.steps ?? []));
    plan.signals.push(...(l.signals ?? []).map((s) => ({ ...s, along: s.along + offset })));
    plan.distance_m += l.distance_m;
    plan.duration_s += l.duration_s;
    offset += l.distance_m;
  }
  return plan;
}

type OsrmStep = {
  distance: number;
  name: string;
  maneuver: { type: string; modifier?: string; location: [number, number]; exit?: number };
};

const UA = { 'User-Agent': 'VeloDriver/1.0 (velodriver.adm@gmail.com)' };

async function fetchJson(url: string, init: RequestInit = {}, ms = 8000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// semáforos por área de ~5 km, guardados enquanto o app está aberto
const signalCache = new Map<string, LatLng[]>();
async function signalsInBox(s0: number, w0: number, n0: number, e0: number): Promise<LatLng[]> {
  const g = 0.05;
  const s = Math.floor(s0 / g) * g;
  const w = Math.floor(w0 / g) * g;
  const n = Math.ceil(n0 / g) * g;
  const e = Math.ceil(e0 / g) * g;
  const key = [s, w, n, e].map((v) => v.toFixed(2)).join(',');
  const hit = signalCache.get(key);
  if (hit) return hit;
  const q = `[out:json][timeout:15];node["highway"="traffic_signals"](${s.toFixed(3)},${w.toFixed(3)},${n.toFixed(3)},${e.toFixed(3)});out skel;`;
  for (const url of [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]) {
    const data = (await fetchJson(
      url,
      { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) },
      6000
    )) as { elements?: { lat: number; lon: number }[] } | null;
    if (data?.elements) {
      const pts = data.elements.map((el) => ({ lat: el.lat, lng: el.lon }));
      signalCache.set(key, pts);
      return pts;
    }
  }
  return [];
}

async function routeOnDevice(from: LatLng, to: LatLng): Promise<RoutePlan | null> {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?steps=true&geometries=geojson&overview=full&alternatives=false`;
  const data = (await fetchJson(url, { headers: UA })) as {
    routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] }; legs: { steps: OsrmStep[] }[] }[];
  } | null;
  const route = data?.routes?.[0];
  if (!route) return null;

  const line: LatLng[] = route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  const every = Math.max(1, Math.ceil(line.length / 500));
  const path = line.filter((_, i) => i % every === 0 || i === line.length - 1);
  const steps: RouteStep[] = (route.legs[0]?.steps ?? []).map((st) => ({
    type: st.maneuver.type,
    modifier: st.maneuver.modifier ?? null,
    exit: st.maneuver.exit ?? null,
    name: st.name ?? '',
    distance: Math.round(st.distance),
    lat: st.maneuver.location[1],
    lng: st.maneuver.location[0],
  }));

  // semáforos a até 18 m da rota, na ordem do trajeto
  let signals: RoutePlan['signals'] = [];
  const lats = line.map((p) => p.lat);
  const lngs = line.map((p) => p.lng);
  const pad = 0.002;
  const box = [Math.min(...lats) - pad, Math.min(...lngs) - pad, Math.max(...lats) + pad, Math.max(...lngs) + pad];
  if ((box[2] - box[0]) * (box[3] - box[1]) < 0.25) {
    const all = await signalsInBox(box[0], box[1], box[2], box[3]);
    for (const sg of all) {
      const { off, along } = locateOnPath(sg, line);
      if (off <= 18) signals.push({ ...sg, along: Math.round(along) });
    }
    signals.sort((a, b) => a.along - b.along);
    signals = signals.filter((x, i) => i === 0 || x.along - signals[i - 1].along > 25);
  }

  return { distance_m: Math.round(route.distance), duration_s: Math.round(route.duration), path, steps, signals };
}

export function metersBetween(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Ponto mais próximo da rota: distância até ela e quantos metros já foram percorridos. */
export function locateOnPath(p: LatLng, path: LatLng[]): { off: number; along: number } {
  if (path.length < 2) return { off: path.length ? metersBetween(p, path[0]) : Infinity, along: 0 };
  const k = Math.cos((p.lat * Math.PI) / 180) * 111320;
  const m = 110540;
  let best = Infinity;
  let along = 0;
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const ax = (a.lng - p.lng) * k;
    const ay = (a.lat - p.lat) * m;
    const dx = (b.lng - a.lng) * k;
    const dy = (b.lat - a.lat) * m;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    const seg = Math.sqrt(len2);
    if (d < best) {
      best = d;
      along = acc + t * seg;
    }
    acc += seg;
  }
  return { off: best, along };
}

const side = (mod: string | null) => {
  switch (mod) {
    case 'left':
      return 'à esquerda';
    case 'right':
      return 'à direita';
    case 'slight left':
      return 'levemente à esquerda';
    case 'slight right':
      return 'levemente à direita';
    case 'sharp left':
      return 'à esquerda (curva fechada)';
    case 'sharp right':
      return 'à direita (curva fechada)';
    case 'uturn':
      return 'em retorno';
    default:
      return 'em frente';
  }
};

const onto = (name: string) => (name ? ` na ${name}` : '');

/** Texto da manobra em português. */
export function stepText(s: RouteStep): string {
  switch (s.type) {
    case 'depart':
      return s.name ? `Siga pela ${s.name}` : 'Siga em frente';
    case 'arrive':
      return 'Você chegou';
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      return s.exit ? `Na rotatória, pegue a ${s.exit}ª saída${onto(s.name)}` : `Entre na rotatória${onto(s.name)}`;
    case 'exit roundabout':
    case 'exit rotary':
      return `Saia da rotatória${onto(s.name)}`;
    case 'new name':
    case 'continue':
      return s.modifier && s.modifier !== 'straight' ? `Continue ${side(s.modifier)}${onto(s.name)}` : `Continue${onto(s.name)}`;
    case 'merge':
      return `Entre ${side(s.modifier)}${onto(s.name)}`;
    case 'on ramp':
      return `Pegue o acesso ${side(s.modifier)}${onto(s.name)}`;
    case 'off ramp':
      return `Pegue a saída ${side(s.modifier)}${onto(s.name)}`;
    case 'fork':
      return `Na bifurcação, mantenha-se ${side(s.modifier)}${onto(s.name)}`;
    case 'end of road':
      return `No fim da via, vire ${side(s.modifier)}${onto(s.name)}`;
    default:
      if (s.modifier === 'uturn') return `Faça o retorno${onto(s.name)}`;
      if (s.modifier === 'straight') return `Siga em frente${onto(s.name)}`;
      return `Vire ${side(s.modifier)}${onto(s.name)}`;
  }
}

/** Ícone (Ionicons) para a manobra. */
export function stepIcon(s: RouteStep): 'arrow-up' | 'arrow-forward' | 'arrow-back' | 'return-up-back' | 'sync' | 'flag' {
  if (s.type === 'arrive') return 'flag';
  if (s.type.includes('roundabout') || s.type.includes('rotary')) return 'sync';
  if (s.modifier === 'uturn') return 'return-up-back';
  if (s.modifier?.includes('right')) return 'arrow-forward';
  if (s.modifier?.includes('left')) return 'arrow-back';
  return 'arrow-up';
}

/** "240 m", "1,2 km" */
export function distanceText(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

export interface NavState {
  /** próxima manobra (a que o motorista ainda vai fazer) */
  next: RouteStep | null;
  /** manobra seguinte, para o "depois" */
  then: RouteStep | null;
  /** metros até a próxima manobra */
  toNext: number;
  /** metros até o fim da rota */
  remaining: number;
  /** semáforos entre o carro e a próxima manobra */
  signalsBeforeNext: number;
  /** distância até o próximo semáforo, se houver */
  nextSignal: number | null;
  /** fora da rota (precisa recalcular) */
  offRoute: boolean;
  /** índice da próxima manobra, para saber quando ela muda */
  index: number;
}

/** Onde o motorista está na rota e qual é a próxima manobra. */
export function navState(plan: RoutePlan, pos: LatLng): NavState {
  // Blindagem (Pacote 33): a rota pode vir sem steps/signals (função geocode
  // antiga no servidor). Sem os fallbacks, plan.steps.map / plan.signals.filter
  // estouravam e a tela da corrida ficava branca. Sem manobras, não há
  // próxima instrução — o mapa e a rota continuam funcionando.
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const signals = Array.isArray(plan.signals) ? plan.signals : [];
  const path = Array.isArray(plan.path) ? plan.path : [];
  const distance_m = typeof plan.distance_m === 'number' ? plan.distance_m : 0;
  const { off, along } = locateOnPath(pos, path);
  // posição de cada manobra ao longo da rota
  let acc = 0;
  const marks = steps.map((s) => {
    const at = acc;
    acc += s.distance;
    return at;
  });
  let index = marks.findIndex((at, i) => i > 0 && at > along + 8);
  if (index < 0) index = steps.length - 1;
  const next = steps[index] ?? null;
  const toNext = Math.max(0, (marks[index] ?? acc) - along);
  const ahead = signals.filter((s) => s.along > along + 5);
  return {
    next,
    then: steps[index + 1] ?? null,
    toNext,
    remaining: Math.max(0, distance_m - along),
    signalsBeforeNext: ahead.filter((s) => s.along <= along + toNext + 15).length,
    nextSignal: ahead.length ? ahead[0].along - along : null,
    offRoute: off > 60,
    index,
  };
}
