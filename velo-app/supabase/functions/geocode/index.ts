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

type LiqPlace = { lat: string; lon: string; display_name: string; class?: string; type?: string; address?: Record<string, string> };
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
  // Pacote 51: sem teto de distância (intermunicipal é válido). Só
  // sanidade: coordenadas dentro do Brasil.
  const inBrazil = (p: Pt) => p.lat >= -34 && p.lat <= 6 && p.lng >= -74 && p.lng <= -34;
  if (!inBrazil(from) || !inBrazil(to)) return { error: "Coordenadas fora do Brasil" };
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
      const near = isPt(body.near) ? (body.near as Pt) : null;

      // Pacote 51 — busca que entende outra cidade:
      // antes era UMA consulta limitada a uma caixa ao redor de quem busca
      // (bounded=1) e o Brasil inteiro só entrava se ela voltasse vazia;
      // depois tudo era reordenado por distância. "Natal rn" em Mossoró
      // trazia "Rua Natal" e a cidade nunca aparecia. Agora: consultas
      // nacional + local em paralelo, variantes normalizadas (UF por
      // extenso, vírgulas, sem número) e ranking por intenção — nome de
      // cidade traz a cidade no topo; endereço com cidade citada traz
      // aquela cidade primeiro. Distância só desempata.
      const UF: Record<string, string> = {
        ac: "Acre", al: "Alagoas", ap: "Amapá", am: "Amazonas", ba: "Bahia",
        ce: "Ceará", df: "Distrito Federal", es: "Espírito Santo", go: "Goiás",
        ma: "Maranhão", mt: "Mato Grosso", ms: "Mato Grosso do Sul",
        mg: "Minas Gerais", pa: "Pará", pb: "Paraíba", pr: "Paraná",
        pe: "Pernambuco", pi: "Piauí", rj: "Rio de Janeiro",
        rn: "Rio Grande do Norte", rs: "Rio Grande do Sul", ro: "Rondônia",
        rr: "Roraima", sc: "Santa Catarina", sp: "São Paulo", se: "Sergipe",
        to: "Tocantins",
      };
      const norm = (t: string) =>
        t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
      const words = norm(q).split(" ").filter(Boolean);
      const ufWord = words.find((w) => UF[w]);
      const streetWords = ["rua", "avenida", "av", "travessa", "alameda", "rodovia", "estrada", "praca", "largo", "beco"];
      const hasNumber = words.some((w) => /^\d+$/.test(w));
      const cityLike = !hasNumber && !words.some((w) => streetWords.includes(w)) && words.length <= 4;
      const cityText = words.filter((w) => w !== ufWord).join(" ");

      const variants = new Set<string>([q]);
      if (ufWord) variants.add(`${cityText}, ${UF[ufWord]}, Brasil`);
      if (cityLike && !ufWord) variants.add(`${q}, Brasil`);
      if (hasNumber) variants.add(q.replace(/,?\s*\d+\b/, "").trim()); // sem o número da casa

      const ask = async (url: string): Promise<LiqPlace[]> => {
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
          if (!r.ok) return [];
          const data = await r.json();
          return Array.isArray(data) ? (data as LiqPlace[]) : [];
        } catch {
          return [];
        }
      };
      const base = (text: string, extra = "") =>
        `${BASE}/autocomplete?key=${KEY}&q=${encodeURIComponent(text)}` +
        `&countrycodes=br&limit=20&dedupe=1&normalizecity=1&format=json${extra}`;
      const jobs: Promise<LiqPlace[]>[] = [];
      for (const v of variants) jobs.push(ask(base(v)));
      if (cityLike) {
        // nome de cidade: pede só localidades, Brasil inteiro, sem viés local
        jobs.push(ask(base(ufWord ? `${cityText}, ${UF[ufWord]}` : q, "&tag=place:city,place:town,place:municipality")));
      }
      if (near) {
        const d = 1.6;
        const box = `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
        jobs.push(ask(base(q, `&viewbox=${box}&bounded=1`))); // relevância local, sem esconder o resto
      }
      const batches = await Promise.all(jobs);
      const seen = new Set<string>();
      const all: LiqPlace[] = [];
      for (const batch of batches) {
        for (const item of batch) {
          const key = `${Number(item.lat).toFixed(4)},${Number(item.lon).toFixed(4)}|${norm(item.display_name)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          all.push(item);
        }
      }
      if (!all.length) return json({ results: [] });

      const score = (item: LiqPlace) => {
        const name = norm(item.display_name);
        const first = name.split(" ").slice(0, 4).join(" ");
        const addr = item.address ?? {};
        const itemCity = norm(addr.city ?? addr.town ?? addr.municipality ?? "");
        const itemState = norm(addr.state ?? "");
        let sc = 0;
        const isLocality = item.class === "place" && ["city", "town", "municipality", "village"].includes(item.type ?? "");
        if (cityLike && isLocality && (first.startsWith(cityText) || itemCity === cityText)) sc += 100;
        if (ufWord && itemState === norm(UF[ufWord])) sc += 40;
        // endereço citando outra cidade no fim ("... 409 Parnamirim"):
        // resultado naquela cidade ganha de rua homônima em outra.
        const lastWords = words.slice(-2).join(" ");
        if (!cityLike && itemCity && (lastWords.endsWith(itemCity) || words.includes(itemCity))) sc += 60;
        if (words.every((w) => name.includes(w))) sc += 20;
        if (near) sc -= Math.min(30, meters(near, { lat: Number(item.lat), lng: Number(item.lon) }) / 10000);
        return sc;
      };
      const results = all
        .map((item) => ({ item, sc: score(item) }))
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 8)
        .map(({ item }) => ({ lat: Number(item.lat), lng: Number(item.lon), address: item.display_name }));
      return json({ results });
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
