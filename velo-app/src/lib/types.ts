export type Role = 'passenger' | 'driver' | 'admin';

export type RideStatus =
  | 'requested'
  | 'accepted'
  | 'arriving'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

/** card = cartão de crédito/débito na maquininha do motorista (Velo 39) */
export type PaymentMethod = 'cash' | 'pix' | 'card';

export interface Profile {
  id: string;
  full_name: string;
  phone: string | null;
  role: Role;
}

export interface Driver {
  id: string;
  status: 'pending' | 'approved' | 'blocked';
  cnh_number?: string | null;
  cnh_has_ear: boolean;
  is_online: boolean;
  lat: number | null;
  lng: number | null;
  rating_avg: number;
  rating_count: number;
}

export interface Vehicle {
  plate: string;
  model: string;
  color: string;
  year?: number | null;
}

export interface Ride {
  id: string;
  /** paradas no caminho (Velo 23), na ordem */
  stops?: Place[];
  passenger_id: string;
  driver_id: string | null;
  status: RideStatus;
  origin_lat: number;
  origin_lng: number;
  origin_address: string;
  dest_lat: number;
  dest_lng: number;
  dest_address: string;
  distance_km: number;
  est_minutes: number;
  fare_cents: number;
  commission_cents: number;
  payment_method: PaymentMethod;
  created_at: string;
  /** Velo 53: quando o pedido entrou (ou voltou) na fila; renovado ao "Continuar procurando" */
  requested_at?: string | null;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  meter_km: number;
  trip_minutes: number | null;
  giroback_cents: number;
  category?: string;
  /** Velo 13: motorista a 400 m do destino */
  near_dest_at?: string | null;
  /** P0 (Velo 32): código de 4 dígitos que a passageira informa ao motorista.
      Só é devolvido para a passageira, com a corrida aceita ou aguardando embarque. */
  verification_code?: string | null;
  verified_at?: string | null;
  /** Velo 58: se esta corrida exige o código para iniciar (chave no painel).
      Ausente = banco sem o Velo 58: trata como exigido. */
  code_required?: boolean;
  /** Velo 37: parte da corrida paga com Velo Coin (centavos) */
  coin_used_cents?: number;
}

/** Retorno de get_active_ride(): corrida + dados da outra parte */
export interface ActiveRide extends Ride {
  driver?: {
    name: string;
    phone: string | null;
    // P0 (Velo 35): true quando o telefone veio mascarado — para a passageira,
    // o telefone real do motorista nunca chega ao app.
    phone_masked?: boolean;
    /** Velo 37: foto aprovada pela gestão (caminho no armazenamento) */
    photo_path?: string | null;
    lat: number | null;
    lng: number | null;
    rating: number;
    /** Velo 39: nº de avaliações, corridas feitas e desde quando está na VELO */
    rating_count?: number;
    rides?: number;
    since?: string;
    vehicle: Vehicle | null;
    /** só vem para o passageiro, em corrida paga com Pix (Velo 19) */
    pix?: { type: 'cpf' | 'celular' | 'email' | 'aleatoria'; key: string; name: string | null } | null;
  };
  passenger?: { name: string; phone: string | null; photo_path?: string | null; rating?: number; rating_count?: number };
}

export interface OpenRide {
  stops?: Place[];
  id: string;
  origin_address: string;
  dest_address: string;
  origin_lat: number;
  origin_lng: number;
  dest_lat: number;
  dest_lng: number;
  distance_km: number;
  est_minutes: number;
  fare_cents: number;
  payment_method: PaymentMethod;
  pickup_km: number;
  created_at: string;
  // list_open_rides_v2 (Velo 11)
  category?: string;
  category_name?: string;
  commission_cents?: number;
  giroback_estimate_cents?: number;
  // list_open_rides_v3 (Velo 14): adicional da dinâmica, já somado em fare_cents
  surge_cents?: number;
  dynamic_reasons?: string[] | null;
  dynamic_multiplier?: number | null;
  // list_open_rides_v5 (Velo 25)
  passenger_rating?: number | null;
  passenger_rides?: number | null;
  per_km_cents?: number | null;
  on_my_way?: boolean | null;
  // list_open_rides_v6 (Velo 37): parte paga com Velo Coin
  coin_used_cents?: number | null;
}

/** Zona da dinâmica (surge_map, Velo 14) */
export interface SurgeZone {
  lat: number;
  lng: number;
  radius_km: number;
  amount_cents: number;
  people: number;
  drivers: number;
  label: string | null;
  manual: boolean;
}

export interface Place {
  lat: number;
  lng: number;
  address: string;
}

export interface FareEstimate {
  distance_km: number;
  est_minutes: number;
  fare_cents: number;
}

/* ---------------- Níveis, acerto semanal e Velo Carry ---------------- */

export type DriverLevelName = 'bronze' | 'prata' | 'ouro' | 'diamante';

/** Retorno de driver_level() */
export interface DriverLevel {
  level: DriverLevelName;
  rides: number;
  km: number;
  rating: number;
  months: number;
  next: DriverLevelName | null;
  need_rides: number | null;
  need_rating: number | null;
  need_months: number | null;
}

/** Retorno de my_week_preview() */
export interface WeekPreview {
  week_start: string;
  rides: number;
  km: number;
  gross_cents: number;
  commission_cents: number;
  giroback_cents: number;
  net_earnings_cents: number;
  carry_due_cents: number;
  carry_cap_cents: number;
  carry_estimate_cents: number;
  balance_estimate_cents: number;
  carry_cap_pct: number;
  carry_min_week_cents: number;
}

export interface WeeklyStatement {
  id: string;
  week_start: string;
  rides_count: number;
  gross_cents: number;
  commission_cents: number;
  giroback_cents: number;
  net_earnings_cents: number;
  carry_cap_cents: number;
  carry_cents: number;
  balance_cents: number;
  status: 'open' | 'settled';
  settled_at: string | null;
}

export type CarryCategory = 'oficina' | 'lava_jato' | 'locadora' | 'loja' | 'alimentacao' | 'outro';

export interface CarryPartner {
  name: string;
  category: CarryCategory;
  phone: string | null;
  address: string | null;
}

export interface CarryPlan {
  id: string;
  title: string;
  description: string;
  price_cents: number;
  billing: 'one_time' | 'monthly';
  installments: number;
  grace_days: number;
  active: boolean;
  partner: CarryPartner | null;
}

export interface CarrySubscription {
  id: string;
  plan_id: string;
  status: 'active' | 'suspended' | 'cancelled' | 'finished';
  price_cents: number;
  billing: 'one_time' | 'monthly';
  installments: number;
  grace_days: number;
  benefits_from: string | null;
  created_at: string;
  plan: { title: string; partner: { name: string; phone: string | null } | null } | null;
  carry_installments: { amount_cents: number; status: 'pending' | 'paid' | 'cancelled'; due_week: string }[];
}

/* ---------------- Categorias, mapa, chat (Velo 11) ---------------- */

/** Linha de estimate_fares(): preço e chegada por categoria */
export interface CategoryFare {
  category: string;
  name: string;
  description: string;
  active: boolean;
  fare_cents: number;
  distance_km: number;
  est_minutes: number;
  drivers_nearby: number;
  eta_minutes: number | null;
  /** Velo 14: adicional da dinâmica já incluído em fare_cents */
  surge_cents?: number;
  /** Velo 60: motivos da dinâmica (ex.: ["chuva +30%","pico +20%"]) */
  dynamic_reasons?: string[] | null;
  /** Velo 60: multiplicador efetivo já com tetos */
  dynamic_multiplier?: number | null;
}

export interface NearbyCar {
  lat: number;
  lng: number;
  category: string;
}

export interface HeatCell {
  lat: number;
  lng: number;
  weight: number;
}

export interface RideMessage {
  id: string;
  ride_id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

/** Zona de risco (Velo 34): área de atenção cadastrada pela VELO */
export interface RiskZone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  level: 'atencao' | 'alto';
  distance_m: number;
}

/** Registro de gravação de áudio da corrida (Velo 33) */
export interface RideAudio {
  id: string;
  ride_id: string;
  recorded_by: string;
  role: 'driver' | 'passenger';
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  status: 'gravado' | 'apagado';
}
