// Edge Function: geocode
// Busca de endereços (texto -> coordenadas) e endereço reverso (coordenadas -> texto)
// usando LocationIQ. A chave fica SÓ no servidor (secret LOCATIONIQ_KEY),
// nunca dentro do app.
// Publicar com "Verify JWT" DESLIGADO: o login é conferido aqui no código
// (compatível com as chaves novas sb_publishable_ do Supabase).
//
// POST { "q": "Av. Roberto Freire, Natal" }          -> lista de resultados
// POST { "lat": -5.79, "lng": -35.21 }               -> endereço do ponto
// POST { "route": { "from": {lat,lng}, "to": {lat,lng} } }
//      -> rota real pelas ruas (LocationIQ; reserva: OSRM), instruções de curva
//         e semáforos ao longo da rota (OpenStreetMap / Overpass)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const KEY = Deno.env.get("LOCATIONIQ_KEY") ?? "";
const BASE = "https://us1.locationiq.com/v1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

type LiqPlace = { lat: string; lon: string; display_name: string };
type Pt = { lat: number; lng: number };
type OsrmStep = {
  distance: number;
  duration: number;
  name: string;
  maneuver: { type: string; modifier?: string; location: [number, number]; exit?: number };
};
type OsrmRoute = {
  distance: number;
  duration: number;
  geometry: { coordinates: [number, number][] };
  legs: { steps: OsrmStep[] }[];
};

const isPt = (p: unknown): p is Pt =>
  !!p && typeof (p as Pt).lat === "number" && typeof (p as Pt).lng === "number" &&
  Math.abs((p as Pt).lat) <= 90 && Math.abs((p as Pt).lng) <= 180;

function meters(a: Pt, b: Pt) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// distância (m) de um ponto a um segmento, em projeção local plana (suficiente para < 1 km)
function toSegment(p: Pt, a: Pt, b: Pt) {
  const k = Math.cos(p.lat * Math.PI / 180) * 111320, m = 110540;
  const ax = (a.lng - p.lng) * k, ay = (a.lat - p.lat) * m, bx = (b.lng - p.lng) * k, by = (b.lat - p.lat) * m;
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

async function directions(from: Pt, to: Pt): Promise<OsrmRoute | null> {
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const q = "steps=true&geometries=geojson&overview=full&alternatives=false";
  const urls = [
    `${BASE}/directions/driving/${coords}?key=${KEY}&${q}`,
    `https://router.project-osrm.org/route/v1/driving/${coords}?${q}`, // reserva gratuita
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const data = await r.json();
      if (data?.routes?.[0]) return data.routes[0] as OsrmRoute;
    } catch {
      // tenta a próxima
    }
  }
  return null;
}

// semáforos de uma área, guardados por 12 h na memória da função
const signalCache = new Map<string, { at: number; pts: Pt[] }>();
async function trafficSignals(s0: number, w0: number, n0: number, e0: number): Promise<Pt[]> {
  // arredonda para uma grade de ~5 km: rotas da mesma região reaproveitam a mesma consulta
  const g = 0.05;
  const s = Math.floor(s0 / g) * g, w = Math.floor(w0 / g) * g, n = Math.ceil(n0 / g) * g, e = Math.ceil(e0 / g) * g;
  const key = [s, w, n, e].map((v) => v.toFixed(2)).join(",");
  const hit = signalCache.get(key);
  if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.pts;
  const query = `[out:json][timeout:15];node["highway"="traffic_signals"](${s.toFixed(3)},${w.toFixed(3)},${n.toFixed(3)},${e.toFixed(3)});out skel;`;
  // servidor principal e reservas (o principal às vezes fica lotado)
  const servers = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  for (const url of servers) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "VeloDriver/1.0 (velodriver.adm@gmail.com)" },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) continue;
      const data = await r.json(); // servidor lotado responde HTML: cai no catch e tenta o próximo
      const pts: Pt[] = (data.elements ?? []).map((el: { lat: number; lon: number }) => ({ lat: el.lat, lng: el.lon }));
      if (signalCache.size > 200) signalCache.clear();
      signalCache.set(key, { at: Date.now(), pts });
      return pts;
    } catch {
      // próximo servidor
    }
  }
  return [];
}

async function buildRoute(from: Pt, to: Pt) {
  if (meters(from, to) > 200000) return { error: "Distância grande demais" };
  const route = await directions(from, to);
  if (!route) return { error: "Rota indisponível agora" };

  const line: Pt[] = route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  // reduz a linha para no máximo ~500 pontos (o mapa fica leve no celular)
  const stepN = Math.max(1, Math.ceil(line.length / 500));
  const path = line.filter((_, i) => i % stepN === 0 || i === line.length - 1);

  const steps = (route.legs[0]?.steps ?? []).map((st) => ({
    type: st.maneuver.type,
    modifier: st.maneuver.modifier ?? null,
    exit: st.maneuver.exit ?? null,
    name: st.name ?? "",
    distance: Math.round(st.distance),
    lat: st.maneuver.location[1],
    lng: st.maneuver.location[0],
  }));

  // semáforos a até 18 m da rota, na ordem do trajeto
  const lats = line.map((p) => p.lat), lngs = line.map((p) => p.lng);
  const pad = 0.002;
  const box = [Math.min(...lats) - pad, Math.min(...lngs) - pad, Math.max(...lats) + pad, Math.max(...lngs) + pad];
  let signals: (Pt & { along: number })[] = [];
  if ((box[2] - box[0]) * (box[3] - box[1]) < 0.25) {
    const all = await trafficSignals(box[0], box[1], box[2], box[3]);
    let acc = 0;
    const cum: number[] = [0];
    for (let i = 1; i < line.length; i++) { acc += meters(line[i - 1], line[i]); cum.push(acc); }
    for (const sgn of all) {
      let best = Infinity, along = 0;
      for (let i = 1; i < line.length; i++) {
        const d = toSegment(sgn, line[i - 1], line[i]);
        if (d < best) { best = d; along = cum[i - 1] + meters(line[i - 1], sgn); }
      }
      if (best <= 18) signals.push({ ...sgn, along: Math.round(along) });
    }
    signals.sort((a, b) => a.along - b.along);
    // dois nós do mesmo cruzamento viram um só semáforo
    signals = signals.filter((s2, i) => i === 0 || s2.along - signals[i - 1].along > 25);
  }

  return {
    distance_m: Math.round(route.distance),
    duration_s: Math.round(route.duration),
    path,
    steps,
    signals,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  if (!KEY) return json({ error: "LOCATIONIQ_KEY não configurada no servidor" }, 500);

  // Só usuários logados no app podem usar a busca (confere o token no Supabase Auth)
  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return json({ error: "Faça login" }, 401);
  const who = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey },
  });
  if (!who.ok) return json({ error: "Sessão inválida, faça login de novo" }, 401);

  let body: { q?: string; near?: unknown; lat?: number; lng?: number; route?: { from?: unknown; to?: unknown } };
  try {
    body = await req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  try {
    if (body.route) {
      const { from, to } = body.route;
      if (!isPt(from) || !isPt(to)) return json({ error: "Envie route.from e route.to com lat/lng" }, 400);
      const result = await buildRoute(from, to);
      return json(result, "error" in result ? 502 : 200);
    }

    if (typeof body.q === "string") {
      const q = body.q.trim().slice(0, 200);
      if (q.length < 3) return json({ results: [] });
      const base = `${BASE}/autocomplete?key=${KEY}&q=${encodeURIComponent(q)}` +
        `&countrycodes=br&limit=8&accept-language=pt&format=json`;
      // Pacote 37: com a posição de quem busca, procura primeiro na região
      // (caixa de ~1,6° ≈ 180 km, o estado/cidade da pessoa) e só depois no Brasil.
      const near = isPt(body.near) ? (body.near as Pt) : null;
      const ask = async (url: string): Promise<LiqPlace[] | null> => {
        const r = await fetch(url);
        if (r.status === 404) return [];
        if (!r.ok) return null;
        return (await r.json()) as LiqPlace[];
      };
      let data: LiqPlace[] | null = null;
      if (near) {
        const d = 1.6;
        const box = `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
        data = await ask(`${base}&viewbox=${box}&bounded=1`);
      }
      if (!data || data.length === 0) data = await ask(base);
      if (data === null) return json({ error: "Falha na busca" }, 502);
      let results = data.map((p) => ({ lat: Number(p.lat), lng: Number(p.lon), address: p.display_name }));
      if (near) results = results.sort((a, b) => meters(near, a) - meters(near, b));
      return json({ results: results.slice(0, 6) });
    }

    if (typeof body.lat === "number" && typeof body.lng === "number") {
      const url = `${BASE}/reverse?key=${KEY}&lat=${body.lat}&lon=${body.lng}` +
        `&accept-language=pt&format=json`;
      const r = await fetch(url);
      if (!r.ok) return json({ address: "" });
      const p = (await r.json()) as LiqPlace;
      return json({ address: p.display_name ?? "" });
    }

    return json({ error: "Envie q ou lat/lng" }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
