/** Célula do mapa de calor com mais pedidos, com distância e direção a partir do motorista. */
export function bestHotspot(
  cells: { lat: number; lng: number; weight: number }[],
  from: { lat: number; lng: number },
): { lat: number; lng: number; km: number; dir: string } | null {
  if (!cells.length) return null;
  // pesa a procura pela distância: perto e movimentado ganha de longe e movimentado
  let best: { c: (typeof cells)[number]; score: number; km: number } | null = null;
  for (const c of cells) {
    const km = distanceKm(from, c);
    if (km > 8) continue;
    const score = c.weight / (1 + km * 0.6);
    if (!best || score > best.score) best = { c, score, km };
  }
  if (!best) return null;
  return { lat: best.c.lat, lng: best.c.lng, km: best.km, dir: direction(from, best.c) };
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const DIRS = ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'];
function direction(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const y = b.lat - a.lat;
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  const deg = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8];
}
