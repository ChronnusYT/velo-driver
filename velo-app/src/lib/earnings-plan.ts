import Storage from 'expo-sqlite/kv-store';

/**
 * Planejamento de Ganhos (Pacote 37). Tudo é calculado no celular a partir da
 * meta do motorista e do histórico de corridas dele na VELO. A meta é o que
 * ele quer LEVAR PARA CASA: depois da comissão da VELO e da gasolina.
 */
export type PlanPeriod = 'dia' | 'semana' | 'mes';
export type Fuel = 'gasolina' | 'etanol';

export interface EarningsPlan {
  goalCents: number;
  period: PlanPeriod;
  daysPerWeek: number;
  hoursPerDay: number;
  fuel: Fuel;
  fuelPriceCents: number;
  kmPerLiter: number | null; // null = usa a estimativa pelo modelo do veículo
}

const KEY = 'velo.earnings-plan.v1';
export const DEFAULT_PLAN: EarningsPlan = {
  goalCents: 15000,
  period: 'dia',
  daysPerWeek: 6,
  hoursPerDay: 8,
  fuel: 'gasolina',
  fuelPriceCents: 629,
  kmPerLiter: null,
};

export function getPlan(): EarningsPlan {
  try {
    const raw = Storage.getItemSync(KEY);
    return raw ? { ...DEFAULT_PLAN, ...JSON.parse(raw) } : DEFAULT_PLAN;
  } catch {
    return DEFAULT_PLAN;
  }
}

export function savePlan(p: EarningsPlan) {
  try {
    Storage.setItemSync(KEY, JSON.stringify(p));
  } catch {
    // sem armazenamento: vale só até fechar o app
  }
}

/**
 * Consumo médio na cidade, com gasolina (km/l). Valores aproximados de
 * referência (tabelas do Inmetro/fabricantes); o motorista pode corrigir.
 */
const CONSUMO: [RegExp, number][] = [
  [/\bkwid\b/, 14.9], [/\bmobi\b/, 13.5], [/\bup\b/, 13.1], [/\bonix\b/, 13.0], [/\bhb ?20\b/, 12.3],
  [/\buno\b/, 12.6], [/\bka\b/, 12.6], [/\byaris\b/, 12.6], [/\betios\b/, 12.5], [/\bargo\b/, 12.5],
  [/\bprisma\b/, 12.4], [/\bcronos\b/, 12.2], [/\bpolo\b/, 12.0], [/\bvirtus\b/, 11.9], [/\bgol\b/, 11.8],
  [/\bvoyage\b/, 11.6], [/\bcorolla\b/, 11.6], [/\bsandero\b/, 11.5], [/\blogan\b/, 11.5], [/\bkicks\b/, 11.4],
  [/\bcivic\b/, 11.3], [/\btracker\b/, 11.3], [/\bt-?cross\b/, 11.2], [/\bhr-?v\b/, 11.0], [/\bsaveiro\b/, 11.0],
  [/\bstrada\b/, 10.8], [/\bcreta\b/, 10.6], [/\bduster\b/, 10.2], [/\blivina\b/, 10.0], [/\bfiorino\b/, 10.0],
  [/\bspin\b/, 9.8], [/\brenegade\b/, 9.5],
  // motos
  [/\bpop\b/, 50], [/\bbiz\b/, 45], [/\bfan\b/, 41], [/\bpcx\b/, 41], [/\b(cg|titan|start)\b/, 40],
  [/\bnmax\b/, 39], [/\bfactor\b/, 38], [/\bbros\b/, 37], [/\bfazer\b/, 33], [/\bxre\b/, 30],
];

/** Estimativa de km/l pelo modelo; etanol rende ~70% da gasolina. */
export function estimateKmPerLiter(model: string | null | undefined, isMoto: boolean, fuel: Fuel): number {
  const m = (model ?? '').toLowerCase();
  const hit = CONSUMO.find(([re]) => re.test(m));
  const base = hit ? hit[1] : isMoto ? 38 : 11;
  return Math.round((fuel === 'etanol' ? base * 0.7 : base) * 10) / 10;
}

export interface History {
  /** líquido médio por corrida (depois da comissão), em centavos */
  netPerRide: number;
  /** km médio por corrida, já com o deslocamento até o passageiro */
  kmPerRide: number;
  /** corridas por hora de trabalho */
  ridesPerHour: number;
  fromHistory: boolean;
}

export const DEFAULT_HISTORY: History = { netPerRide: 1000, kmPerRide: 8.5, ridesPerHour: 2, fromHistory: false };

export interface PlanResult {
  day: number; // centavos no bolso por dia
  week: number;
  month: number;
  hour: number;
  ridesPerDay: number;
  hoursNeeded: number;
  kmPerDay: number;
  litersPerDay: number;
  fuelDay: number;
  fuelWeek: number;
  fuelMonth: number;
  grossDay: number | null; // valor das corridas (antes da comissão) por dia; null sem a comissão vigente
  profitPerRide: number; // líquido por corrida já sem a gasolina
  kmPerLiter: number;
}

const WEEKS_PER_MONTH = 4.33;

/** Pacote 62 (B20): commissionPct é a comissão vigente lida do servidor (sem padrão fixo). */
export function computePlan(p: EarningsPlan, h: History, kmPerLiter: number, commissionPct: number | null): PlanResult {
  const days = Math.max(1, Math.min(7, p.daysPerWeek));
  const day =
    p.period === 'dia' ? p.goalCents : p.period === 'semana' ? p.goalCents / days : p.goalCents / (days * WEEKS_PER_MONTH);
  const fuelPerRide = (h.kmPerRide / Math.max(1, kmPerLiter)) * p.fuelPriceCents;
  const profitPerRide = Math.max(1, h.netPerRide - fuelPerRide);
  const ridesPerDay = day / profitPerRide;
  const kmPerDay = ridesPerDay * h.kmPerRide;
  const litersPerDay = kmPerDay / Math.max(1, kmPerLiter);
  const fuelDay = litersPerDay * p.fuelPriceCents;
  return {
    day,
    week: day * days,
    month: day * days * WEEKS_PER_MONTH,
    hour: day / Math.max(1, p.hoursPerDay),
    ridesPerDay,
    hoursNeeded: ridesPerDay / Math.max(0.5, h.ridesPerHour),
    kmPerDay,
    litersPerDay,
    fuelDay,
    fuelWeek: fuelDay * days,
    fuelMonth: fuelDay * days * WEEKS_PER_MONTH,
    grossDay: commissionPct != null && commissionPct < 100 ? (ridesPerDay * h.netPerRide) / (1 - commissionPct / 100) : null,
    profitPerRide,
    kmPerLiter,
  };
}
