import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Vibration,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PanicButton } from "@/components/panic-button";
import { PixPayCard } from "@/components/pix-pay-card";
import { PhotoAvatar } from "@/components/profile-header";
import { RideAudioRecorder } from "@/components/ride-audio-recorder";
import { ErrorBoundary } from "@/components/error-boundary";
import { RideCodeCard } from "@/components/ride-code-card";
import { RateRide } from "@/components/rate-ride";
import { RideMap } from "@/components/ride-map";
import {
  Badge,
  Button,
  Card,
  Icon,
  Logo,
  Plate,
  RideSteps,
  Route,
  Row,
  T,
  colors,
  fonts,
  radius,
} from "@/components/ui";
import { useActiveRide } from "@/hooks/use-active-ride";
import { useNavigation } from "@/hooks/use-navigation";
import { useAuth } from "@/lib/auth";
import { categoryLabel, money, paymentLabel, shortAddress, statusLabel } from "@/lib/format";
import { getCurrentPosition, reverseGeocode } from "@/lib/geo";
import { fetchRouteVia, type RoutePlan } from "@/lib/route";
import { errorMessage, supabase } from "@/lib/supabase";
import { BelongingsReminder } from "@/components/belongings";
import { CancelSheet, PASSENGER_REASONS } from "@/components/cancel-sheet";
import { DraggableSheet } from "@/components/draggable-sheet";
import { CategoryGroups, GradientRequestButton, PaymentBar, RouteCard, type FareRow } from "@/components/ride-options";
import { glassCircle } from "@/components/liquid-glass";
import { useSettings } from "@/lib/settings";
import { clearTripDraft, getRecentPlaces, isValidBrazilPlace, kmBetween, kmLabel, setTripDraft, useTripDraft } from "@/lib/trip-draft";
import { shareRide } from "@/lib/share";
import type { CategoryFare, FareEstimate, NearbyCar, PaymentMethod, Place } from "@/lib/types";

/**
 * Tela inicial do passageiro — redesign Pacote 36.
 * - Mapa em tela cheia com a barra superior flutuante: menu (hambúrguer),
 *   "Olá, <nome>" e AGORA TAMBÉM um botão de engrenagem de Configuração,
 *   visível sem abrir o Menu (o Pacote 35 só tinha a Configuração dentro
 *   do Menu — foi essa a reclamação do Riccardo).
 * - Categorias com preço, tempo de chegada e selo "Cashback 2%", nas
 *   categorias REAIS do banco (carro/premium/moto — sem Velo Black).
 * - Pacote 51: sem teto de distância (Mossoró → Natal/Fortaleza/
 *   João Pessoa é viagem válida); só coordenada inválida/fora do Brasil
 *   é barrada.
 * - Pacote 52: estimativa e pedido levam a dica da rota real (km/min
 *   pelas ruas, com paradas) para o servidor validar e precificar.
 */
/** Categorias que podem ser pedidas mesmo sem motorista por perto no momento. */
const BASE_CATEGORIES = ["carro", "moto"];

/** Ícone de cada categoria (Velo 37: categorias novas). */

export default function PassengerHome() {
  const { session, profile } = useAuth();
  const { ride, finishedRide, clearFinished, refresh } = useActiveRide(
    session?.user.id,
    "passenger",
  );

  const [origin, setOrigin] = useState<Place | null>(null);
  // altura visível da barra de baixo (o mapa centraliza acima dela)
  const [sheetVisible, setSheetVisible] = useState(260);
  const [destination, setDestination] = useState<Place | null>(null);
  // paradas no caminho (até 2), vindas da tela "Planeje sua viagem" (Velo 23)
  const [stops, setStops] = useState<Place[]>([]);
  const draft = useTripDraft();
  const [recent, setRecent] = useState<Place[]>(() => getRecentPlaces());
  const [estimateState, setEstimateState] = useState<{
    key: string;
    value: FareEstimate;
  } | null>(null);
  const prefs = useSettings();
  const [payment, setPayment] = useState<PaymentMethod>(prefs.defaultPayment);
  // Velo Coin (Velo 37): saldo e % máximo da corrida que pode ser pago com pontos
  const [coinBal, setCoinBal] = useState(0);
  const [coinMaxPct, setCoinMaxPct] = useState(50);
  const [useCoins, setUseCoins] = useState(true);
  const [category, setCategory] = useState("carro");
  const [faresState, setFaresState] = useState<{ key: string; list: CategoryFare[] } | null>(null);
  const [cars, setCars] = useState<NearbyCar[]>([]);
  const [busy, setBusy] = useState(false);

  // posição atual = embarque
  useEffect(() => {
    getCurrentPosition()
      .then(async (p) =>
        setOrigin({ ...p, address: await reverseGeocode(p.lat, p.lng) }),
      )
      .catch((e) => Alert.alert("Localização", errorMessage(e)));
  }, []);

  // volta da tela "Planeje sua viagem": aplica embarque, paradas e destino escolhidos
  useEffect(() => {
    if (!draft.destination) return;
    const t = setTimeout(() => {
      if (draft.origin) setOrigin(draft.origin);
      setStops(draft.stops);
      setDestination(draft.destination);
      setRecent(getRecentPlaces());
    }, 0);
    return () => clearTimeout(t);
  }, [draft.version, draft.destination, draft.origin, draft.stops]);

  function changeDestination() {
    setDestination(null);
    setStops([]);
    clearTripDraft();
  }

  function openPlanner() {
    if (origin) setTripDraft({ origin, stops: [], destination: null });
    router.push("/destino");
  }

  // estimativa de preço (só vale para a origem/destino atuais)
  const stopsKey = stops.map((p) => `${p.lat},${p.lng}`).join("|");
  const routeKey =
    origin && destination
      ? `${origin.lat},${origin.lng}>${stopsKey}>${destination.lat},${destination.lng}`
      : "";
  const invalidPlace =
    origin && destination ? !isValidBrazilPlace(origin) || !isValidBrazilPlace(destination) : false;

  const estimate =
    !invalidPlace && estimateState && estimateState.key === routeKey
      ? estimateState.value
      : null;

  // rota real pelas ruas na tela de confirmação (o efeito que busca a
  // rota fica mais abaixo; o estado mora aqui para a estimativa usar)
  const [preview, setPreview] = useState<{
    key: string;
    plan: RoutePlan;
  } | null>(null);
  const previewPlan = preview && preview.key === routeKey ? preview.plan : null;
  // Pacote 52: dica da rota real (com paradas) para estimativa e pedido.
  // É só uma dica: quem valida e precifica é o servidor. Sem rota ainda,
  // vai null e o servidor estima como antes. Arredondado (1 casa no km,
  // minuto inteiro) para não re-estimar à toa a cada ajuste da rota.
  const routeKm =
    previewPlan && previewPlan.distance_m > 0
      ? Math.round((previewPlan.distance_m / 1000) * 10) / 10
      : null;
  const routeMin =
    previewPlan && previewPlan.duration_s > 0 ? Math.round(previewPlan.duration_s / 60) : null;

  useEffect(() => {
    if (!origin || !destination) return;
    // Coordenada inválida não chama o servidor.
    if (invalidPlace) {
      return;
    }
    const key = routeKey;
    let alive = true;
    const args = {
      p_origin_lat: origin.lat,
      p_origin_lng: origin.lng,
      p_dest_lat: destination.lat,
      p_dest_lng: destination.lng,
    };
    // v4 (Pacote 52) recebe a dica da rota (km/min, podem ser null) e o
    // servidor valida e precifica. Só se a v4 não existir no servidor
    // cai para a cadeia atual: v3 (paradas), v2 (dinâmica) e v1.
    supabase
      .rpc("estimate_fares_v4", { ...args, p_stops: stops, p_route_km: routeKm, p_route_minutes: routeMin })
      .then(async ({ data, error }) => {
        if (error && (error.code === "PGRST202" || /estimate_fares_v4|PGRST202|function/i.test(error.message))) {
          ({ data, error } = await supabase.rpc("estimate_fares_v3", { ...args, p_stops: stops }));
        }
        if (error && !stops.length) ({ data, error } = await supabase.rpc("estimate_fares_v2", args));
        if (error && !stops.length) ({ data, error } = await supabase.rpc("estimate_fares", args));
        if (alive && !error && Array.isArray(data) && data.length) setFaresState({ key, list: data as CategoryFare[] });
      });
    supabase
      .rpc("estimate_fare", {
        p_origin_lat: origin.lat,
        p_origin_lng: origin.lng,
        p_dest_lat: destination.lat,
        p_dest_lng: destination.lng,
      })
      .then(({ data }) => {
        const row = Array.isArray(data) ? data[0] : data;
        if (alive && row) setEstimateState({ key, value: row as FareEstimate });
      });
    return () => {
      alive = false;
    };
    // routeKm/routeMin nas dependências: quando a rota real chega (ou
    // muda de verdade), re-estima já com a dica; a guarda routeKey
    // continua valendo para não mostrar preço de outra rota.
  }, [origin, destination, stops, routeKey, invalidPlace, routeKm, routeMin]);

  const fares = !invalidPlace && faresState && faresState.key === routeKey ? faresState.list : null;
  const chosen = fares?.find((f) => f.category === category) ?? null;
  // Correção A4: estimate_fare é preço de Carro SEM paradas. Ele só pode
  // valer se a categoria escolhida for Carro e não houver parada — senão o
  // botão mostrava preço de Carro e o pedido saía Premium/XL/Pet ou com
  // paradas não precificadas. Sem preço da categoria, não pede.
  const fallbackOk = category === "carro" && stops.length === 0;
  const price = chosen ? chosen.fare_cents : fallbackOk ? estimate?.fare_cents : undefined;
  const coinOff = price != null && useCoins ? Math.min(coinBal, Math.floor((price * coinMaxPct) / 100)) : 0;
  // ao abrir a confirmação, confere o saldo de Velo Coin
  useEffect(() => {
    if (!destination) return;
    let alive = true;
    (async () => {
      const [{ data: w }, { data: fs }] = await Promise.all([
        supabase.rpc("my_velo_cash"),
        supabase.from("fare_settings").select("coin_max_pct").eq("id", 1).single(),
      ]);
      if (!alive) return;
      setCoinBal(Math.max(0, Number((w as { balance_cents?: number } | null)?.balance_cents ?? 0)));
      const pct = (fs as { coin_max_pct?: number } | null)?.coin_max_pct;
      if (pct != null) setCoinMaxPct(pct);
    })();
    return () => {
      alive = false;
    };
  }, [destination]);

  // Pacote 51: carros por perto na home E durante a busca (antes sumiam
  // justamente procurando motorista). Atualiza a cada 30 s, sem polling
  // curto; erro limpa os marcadores em vez de deixar carro fantasma.
  useEffect(() => {
    if (!origin || (ride && ride.status !== "requested")) return;
    let alive = true;
    const load = () =>
      supabase.rpc("nearby_drivers", { p_lat: origin.lat, p_lng: origin.lng }).then(({ data, error }) => {
        if (alive) setCars(error ? [] : ((data as NearbyCar[]) ?? []));
      });
    load();
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [origin, ride?.status]);

  // Velo 39: cartão na maquininha — quantos motoristas com maquininha estão por perto
  const [cardNearby, setCardNearby] = useState<number | null>(null);
  useEffect(() => {
    if (!origin || ride || payment !== "card") return;
    let alive = true;
    const load = () =>
      supabase.rpc("card_drivers_nearby", { p_lat: origin.lat, p_lng: origin.lng }).then(({ data, error }) => {
        // sem o SQL Velo 39 a função não existe: não bloqueia o pedido
        if (alive) setCardNearby(error ? null : Number(data ?? 0));
      });
    load();
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [origin, ride, payment]);
  const noCardDriver = payment === "card" && cardNearby === 0;

  // tempo até o carro livre mais próximo (25 km/h, ruas x 1,3)
  const nearestMin = (() => {
    if (!origin || !cars.length) return null;
    const km = Math.min(
      ...cars.map((c) => {
        const r = Math.PI / 180;
        const dLat = (c.lat - origin.lat) * r;
        const dLng = (c.lng - origin.lng) * r;
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(origin.lat * r) * Math.cos(c.lat * r) * Math.sin(dLng / 2) ** 2;
        return 12742 * Math.asin(Math.sqrt(h));
      }),
    );
    return Math.max(1, Math.round(((km * 1.3) / 25) * 60));
  })();

  // busca a rota real pelas ruas (estado preview/previewPlan definidos
  // junto da estimativa, mais acima)
  useEffect(() => {
    if (!origin || !destination || ride || invalidPlace) return;
    const key = routeKey;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      fetchRouteVia([origin, ...stops, destination]).then((plan) => {
        if (!alive) return;
        if (plan) setPreview({ key, plan });
        else retry = setTimeout(load, 12000);
      });
    load();
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
    };
  }, [origin, destination, ride, stops, routeKey, invalidPlace]);

  // Pacote 50: na busca ("Procurando motorista") ainda não há rota de
  // navegação (sem motorista), então o mapa caía na linha tracejada reta
  // origem→destino. A rota da viagem reaproveita a da estimativa
  // (previewPlan); se o app reabriu já buscando, sem estimativa na memória,
  // busca a rota da corrida uma vez e guarda — sem polling.
  const [tripPlan, setTripPlan] = useState<{ rideId: string; plan: RoutePlan } | null>(null);
  useEffect(() => {
    if (!ride || ride.status !== "requested" || previewPlan) return;
    if (tripPlan?.rideId === ride.id) return;
    let alive = true;
    const rideId = ride.id;
    fetchRouteVia([
      { lat: ride.origin_lat, lng: ride.origin_lng },
      ...(ride.stops ?? []).map((s) => ({ lat: s.lat, lng: s.lng })),
      { lat: ride.dest_lat, lng: ride.dest_lng },
    ]).then((plan) => {
      if (alive && plan) setTripPlan({ rideId, plan });
    });
    return () => {
      alive = false;
    };
  }, [ride, previewPlan, tripPlan?.rideId]);
  const searchingPlan =
    previewPlan ?? (tripPlan && ride && tripPlan.rideId === ride.id ? tripPlan.plan : null);

  async function chooseOnMap(p: { lat: number; lng: number }) {
    if (ride) return;
    if (!isValidBrazilPlace(p)) {
      Alert.alert("Local inválido", "Esse ponto parece fora do Brasil. Marque um destino no Brasil.");
      return;
    }
    setDestination({ ...p, address: await reverseGeocode(p.lat, p.lng) });
  }

  async function requestRide() {
    if (!origin || !destination) return;
    if (invalidPlace) {
      Alert.alert("Local inválido", "Confira embarque e destino: um dos pontos parece fora do Brasil.");
      return;
    }
    setBusy(true);
    // se o endereço de embarque ficou vazio ao abrir o app, busca de novo agora
    let originAddress = origin.address;
    if (!originAddress) {
      originAddress = await reverseGeocode(origin.lat, origin.lng);
      if (originAddress) setOrigin({ ...origin, address: originAddress });
    }
    const base = {
      p_origin_lat: origin.lat,
      p_origin_lng: origin.lng,
      p_origin_address: originAddress,
      p_dest_lat: destination.lat,
      p_dest_lng: destination.lng,
      p_dest_address: destination.address,
      p_payment_method: payment,
    };
    // Pacote 52: v4 recebe a mesma dica da rota da estimativa (km/min,
    // podem ser null); o servidor valida a dica e precifica. Só cai para
    // a v3 se a v4 não existir no servidor — erro de negócio (ex.:
    // corrida em andamento) NÃO repete o pedido por outra função.
    let { data: created, error } = await supabase.rpc("request_ride_v4", {
      ...base,
      p_category: category,
      p_stops: stops,
      p_route_km: routeKm,
      p_route_minutes: routeMin,
    });
    if (error && (error.code === "PGRST202" || /request_ride_v4|PGRST202|function/i.test(error.message))) {
      ({ data: created, error } = await supabase.rpc("request_ride_v3", { ...base, p_category: category, p_stops: stops }));
    }
    // servidor sem o Velo 23 (paradas): pede pela v2, só se não houver parada
    if (error && /request_ride_v3|PGRST202|function/i.test(error.message) && !stops.length) {
      ({ data: created, error } = await supabase.rpc("request_ride_v2", { ...base, p_category: category }));
    }
    // servidor ainda sem a Velo 11: pede como Carro pela função antiga
    if (error && /request_ride_v2|PGRST202|function/i.test(error.message) && category === "carro") {
      ({ data: created, error } = await supabase.rpc("request_ride", base));
    }
    setBusy(false);
    if (error && /pendência/i.test(error.message))
      return Alert.alert("Corrida pendente", errorMessage(error), [
        { text: "Agora não", style: "cancel" },
        { text: "Ver Velo Coin", onPress: () => router.push("/velocash") },
      ]);
    if (error)
      return Alert.alert("Não foi possível pedir", errorMessage(error));
    // Velo Coin: abate parte da corrida com os pontos. Correção A5: o
    // desconto foi anunciado no botão; se a aplicação falhar ou abater
    // menos, o passageiro é avisado na hora com o valor real a pagar —
    // nunca some em silêncio.
    const rideId = (created as { id?: string } | null)?.id;
    if (rideId && coinOff > 0) {
      const { data: coinApplied, error: coinErr } = await supabase.rpc("use_velo_coin", {
        p_ride_id: rideId,
      });
      const applied = coinErr ? 0 : Number(coinApplied ?? 0);
      if (coinErr || applied < coinOff) {
        Alert.alert(
          "Velo Coin não aplicado por completo",
          applied > 0
            ? `Foram abatidos ${money(applied)} dos ${money(coinOff)} anunciados. Você paga o restante ao motorista.`
            : `Não foi possível abater os ${money(coinOff)} de Velo Coin nesta corrida. Você paga o valor cheio ao motorista e seus pontos continuam no saldo.`,
        );
      }
    }
    // Pacote 44: guarda a viagem para restaurar se a busca expirar e o
    // passageiro quiser ajustar categoria/destino sem digitar tudo de novo
    lastTrip.current = { destination, stops, category, payment };
    if (rideId && previewPlan) setTripPlan({ rideId, plan: previewPlan });
    setDestination(null);
    setStops([]);
    clearTripDraft();
    refresh();
  }

  // Pacote 44 — busca com tempo limite: ninguém fica preso esperando.
  // Depois de SEARCH_LIMIT_S sem aceite, a tela mostra o estado
  // "nenhum motorista aceitou ainda" com ações (continuar, ajustar,
  // cancelar). O pedido continua valendo no servidor até o passageiro
  // decidir; se um motorista aceitar nesse meio-tempo, o fluxo segue normal.
  const SEARCH_LIMIT_S = 180;
  const lastTrip = useRef<{ destination: Place; stops: Place[]; category: string; payment: PaymentMethod } | null>(null);
  const [searchExt, setSearchExt] = useState<{ rideId: string | null; count: number }>({ rideId: null, count: 0 });
  const searchExtensions = searchExt.rideId === ride?.id ? searchExt.count : 0;
  const [, setSearchTick] = useState(0);
  const searching = ride?.status === "requested";
  useEffect(() => {
    if (!searching) return;
    const t = setInterval(() => setSearchTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [searching, ride?.id]);
  const searchElapsedS = searching && ride
    ? Math.max(0, Math.floor((Date.now() - new Date(ride.created_at).getTime()) / 1000))
    : 0;
  const searchTimedOut = searching && searchElapsedS >= SEARCH_LIMIT_S * (searchExtensions + 1);
  const searchClock = `${Math.floor(searchElapsedS / 60)}:${String(searchElapsedS % 60).padStart(2, "0")}`;

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const driverPosForNear =
    ride?.driver?.lat != null && ride.driver.lng != null ? { lat: ride.driver.lat, lng: ride.driver.lng } : null;
  // perto do destino: aviso do servidor (Velo 13) ou faltando ~400 m na rota
  const nearDest =
    ride?.status === "in_progress" &&
    (Boolean(ride.near_dest_at) ||
      (driverPosForNear != null &&
        distKm(driverPosForNear, { lat: ride.dest_lat, lng: ride.dest_lng }) < 0.4));
  const warnedNear = useRef<string | null>(null);
  useEffect(() => {
    if (!nearDest || !ride || warnedNear.current === ride.id) return;
    warnedNear.current = ride.id;
    // respeita "Vibrar com avisos da corrida" (Configuração › Notificações e sons)
    if (prefs.vibrate) Vibration.vibrate([0, 300, 150, 300]);
  }, [nearDest, ride, prefs.vibrate]);
  function cancelRide() {
    if (!ride) return;
    // procurando motorista: cancela direto, sem motivo
    if (ride.status === "requested") {
      return Alert.alert("Parar de procurar?", "Seu pedido será cancelado.", [
        { text: "Continuar procurando", style: "cancel" },
        { text: "Cancelar pedido", style: "destructive", onPress: () => doCancel("Desistiu antes do aceite") },
      ]);
    }
    setCancelOpen(true);
  }
  async function doCancel(reason: string) {
    if (!ride) return;
    setCancelBusy(true);
    let { error } = await supabase.rpc("cancel_ride_v2", { p_ride_id: ride.id, p_reason: reason });
    if (error && /cancel_ride_v2|PGRST202/i.test(error.message)) {
      ({ error } = await supabase.rpc("cancel_ride", { p_ride_id: ride.id, p_reason: reason }));
    }
    setCancelBusy(false);
    if (error) return Alert.alert("Não foi possível cancelar", errorMessage(error));
    setCancelOpen(false);
    refresh();
  }
  // Pacote 44: busca expirada — cancela o pedido e volta para a escolha
  // com destino, paradas e categoria já preenchidos.
  async function cancelAndAdjust() {
    const trip =
      lastTrip.current ??
      (ride
        ? {
            destination: { lat: ride.dest_lat, lng: ride.dest_lng, address: ride.dest_address },
            stops: ride.stops ?? [],
            category: ride.category ?? "carro",
            payment: ride.payment_method,
          }
        : null);
    await doCancel("Sem motorista no momento");
    if (trip) {
      setDestination(trip.destination);
      setStops(trip.stops);
      setCategory(trip.category);
      setPayment(trip.payment);
    }
  }

  const mapOrigin = ride
    ? { lat: ride.origin_lat, lng: ride.origin_lng }
    : origin;
  const mapDest = ride
    ? { lat: ride.dest_lat, lng: ride.dest_lng }
    : destination;
  // corrida aceita: rota do motorista até o embarque; em viagem: até o destino (sem voz para o passageiro)
  const rideTarget = ride
    ? ride.status === "in_progress"
      ? { lat: ride.dest_lat, lng: ride.dest_lng }
      : ["accepted", "arriving"].includes(ride.status)
        ? { lat: ride.origin_lat, lng: ride.origin_lng }
        : null
    : null;
  const liveDriver =
    ride?.driver?.lat != null && ride.driver.lng != null
      ? { lat: ride.driver.lat, lng: ride.driver.lng }
      : null;
  const { plan: ridePlan } = useNavigation(rideTarget, liveDriver, false);
  // Pacote 50: buscando motorista, mostra o trajeto da viagem pelas ruas;
  // aceita/em viagem, a rota de navegação do motorista (como antes).
  const mapRoute = ride
    ? ride.status === "requested"
      ? searchingPlan?.path
      : ridePlan?.path
    : previewPlan?.path;
  const driverPos =
    ride?.driver?.lat != null && ride.driver.lng != null
      ? { lat: ride.driver.lat, lng: ride.driver.lng }
      : null;
  const firstName = (profile?.full_name ?? "").split(" ")[0];
  // Pacote 41: lista para a escolha da corrida (categorias novas só com motorista por perto)
  const fareRows: FareRow[] = (fares ?? (estimate ? [{
    category: "carro", name: "VELO Carro", description: "", active: true,
    fare_cents: estimate.fare_cents, distance_km: estimate.distance_km,
    est_minutes: estimate.est_minutes, drivers_nearby: cars.length, eta_minutes: nearestMin,
  } as CategoryFare] : [])).map((f) => ({
    ...f,
    unavailable: f.active && !BASE_CATEGORIES.includes(f.category) && Number(f.drivers_nearby ?? 0) === 0,
  }));
  const choosing = !!destination && !ride && !finishedRide && !invalidPlace;
  const canRequest =
    price != null &&
    (chosen != null || fallbackOk) &&
    !!origin &&
    !noCardDriver &&
    !(chosen != null && !chosen.active) &&
    !(chosen != null && !BASE_CATEGORIES.includes(chosen.category) && Number(chosen.drivers_nearby ?? 0) === 0);

  // Pacote 40: tempo do motorista até o embarque (ou até o destino em viagem)
  const driverEta = (() => {
    if (!ride?.driver || !["accepted", "arriving", "in_progress"].includes(ride.status)) return null;
    const target = ride.status === "in_progress" ? { lat: ride.dest_lat, lng: ride.dest_lng } : { lat: ride.origin_lat, lng: ride.origin_lng };
    let min: number | null = ridePlan && ridePlan.duration_s > 0 ? Math.ceil(ridePlan.duration_s / 60) : null;
    if (min == null && driverPos) min = Math.max(1, Math.ceil(((distKm(driverPos, target) * 1.3) / 25) * 60));
    if (ride.status === "in_progress") return min != null ? `Chegada ao destino em ~${min} min` : null;
    if (driverPos && distKm(driverPos, target) < 0.08) return "O motorista chegou ao local de embarque";
    return min != null ? `Motorista chega em ~${min} min` : "Motorista a caminho";
  })();

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior="padding"
    >
      <View style={{ flex: 1 }}>
        <RideMap
          origin={mapOrigin}
          destination={mapDest}
          driver={driverPos}
          route={mapRoute}
          cars={!ride || ride.status === "requested" ? cars : null}
          look={prefs.mapType}
          onLongPress={chooseOnMap}
          stops={ride ? (ride.stops ?? []) : stops}
          bottomInset={sheetVisible + 16}
        />

        {/* barra superior flutuante — Pacote 36: engrenagem de Configuração
            visível na tela inicial, ao lado de "Olá, <nome>". Antes, a
            Configuração só existia dentro do Menu (hambúrguer). */}
        {choosing && destination && (
          <SafeAreaView edges={["top"]} style={styles.routeTop} pointerEvents="box-none">
            <RouteCard
              from={origin?.address ?? "Seu local"}
              to={destination.address}
              stops={stops.length}
              km={chosen?.distance_km != null ? Number(chosen.distance_km) : estimate?.distance_km != null ? Number(estimate.distance_km) : null}
              minutes={chosen?.est_minutes ?? estimate?.est_minutes ?? null}
              onBack={changeDestination}
              onEdit={() => {
                if (origin) setTripDraft({ origin, stops, destination });
                router.push("/destino");
              }}
            />
          </SafeAreaView>
        )}
        {!choosing && (
        <SafeAreaView
          edges={["top"]}
          style={styles.topBar}
          pointerEvents="box-none"
        >
          <Row gap={10} style={{ flex: 1 }}>
            <Pressable
              style={styles.menuBtn}
              onPress={() => router.push("/conta")}
              accessibilityRole="button"
              accessibilityLabel="Abrir menu: perfil, corridas, pagamento e configurações"
            >
              <Icon name="menu" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.hello}>
              <Logo mark height={22} />
              <T v="strong" numberOfLines={1} style={{ fontSize: 14, flexShrink: 1 }}>
                {firstName ? `Olá, ${firstName}` : "VELO"}
              </T>
            </View>
          </Row>
          <Pressable
            style={styles.menuBtn}
            onPress={() => router.push("/config")}
            accessibilityRole="button"
            accessibilityLabel="Abrir Configuração: conta, voz e mapa, notificações, privacidade e segurança"
          >
            <Icon name="settings-outline" size={24} color={colors.text} />
          </Pressable>
          {ride &&
            ["accepted", "arriving", "in_progress"].includes(ride.status) && (
              <PanicButton
                rideId={ride.id}
                plate={ride.driver?.vehicle?.plate}
              />
            )}
        </SafeAreaView>
        )}
      </View>

      <DraggableSheet
        variant="blue"
        onVisibleHeight={setSheetVisible}
        expandWhen={ride?.status ?? null}
        more={
          choosing && fareRows.some((f) => f.active && !["carro", "moto"].includes(f.category)) ? (
            <CategoryGroups fares={fareRows} selected={category} onSelect={setCategory} part="rest" onBlue />
          ) : undefined
        }
        footer={
          choosing ? (
            <View style={{ gap: 8 }}>
              <PaymentBar
                payment={payment}
                onChange={setPayment}
                coinBal={coinBal}
                useCoins={useCoins}
                onToggleCoins={() => setUseCoins(!useCoins)}
                coinOff={coinOff}
                noCardDriver={noCardDriver}
                onBlue
              />
              <GradientRequestButton
                price={price != null ? money(price - coinOff) : null}
                label={`Solicitar ${chosen?.name ?? "VELO"}`}
                onPress={requestRide}
                loading={busy}
                disabled={!canRequest}
                onBlue
              />
            </View>
          ) : undefined
        }>
        <View style={{ gap: 14 }}>
          {finishedRide && !ride ? (
            <RateRide
              onBlue
              ride={finishedRide}
              who="o motorista"
              onDone={clearFinished}
            />
          ) : ride ? (
            /* ---------------- corrida em andamento ---------------- */
            <>
              <View style={{ gap: 10 }}>
                <Row style={{ justifyContent: "space-between" }}>
                  <T v="h2" style={{ flex: 1, color: "#FFFFFF" }}>{statusLabel[ride.status]}</T>
                  {["requested", "accepted", "arriving"].includes(ride.status) ? (
                    <Pressable
                      onPress={cancelRide}
                      accessibilityRole="button"
                      accessibilityLabel="Cancelar corrida"
                      hitSlop={8}
                      style={styles.cancelChip}
                    >
                      <Icon name="close-circle-outline" size={16} color={colors.danger} />
                      <T style={{ color: colors.danger, fontFamily: fonts.semibold, fontSize: 13 }}>Cancelar</T>
                    </Pressable>
                  ) : (
                    <Badge
                      label={paymentLabel[ride.payment_method]}
                      tone="brand"
                      icon="wallet-outline"
                    />
                  )}
                </Row>
                <CancelSheet
                  visible={cancelOpen}
                  title="Por que você quer cancelar?"
                  warning={ride.status === "arriving" ? "O motorista já está no local de embarque." : "O motorista será avisado na hora."}
                  reasons={PASSENGER_REASONS}
                  busy={cancelBusy}
                  onClose={() => setCancelOpen(false)}
                  onConfirm={doCancel}
                />
                <RideSteps status={ride.status} />
              </View>

              {ride.verification_code && ["accepted", "arriving"].includes(ride.status) && (
                <RideCodeCard code={ride.verification_code} />
              )}

              {ride.status === "in_progress" && nearDest && <BelongingsReminder />}

              {Number(ride.coin_used_cents ?? 0) > 0 && (
                <Row gap={8} style={styles.coinNote}>
                  <Icon name="logo-bitcoin" size={16} color={colors.brand} />
                  <T style={{ flex: 1, fontSize: 13, color: colors.text }}>
                    {money(Number(ride.coin_used_cents))} pagos com Velo Coin. Você paga {money(ride.fare_cents - Number(ride.coin_used_cents))} ao motorista.
                  </T>
                </Row>
              )}

              {ride.payment_method === "pix" && ["arriving", "in_progress"].includes(ride.status) && ride.driver && (
                <PixPayCard pix={ride.driver.pix} amountCents={ride.fare_cents - Number(ride.coin_used_cents ?? 0)} driverName={ride.driver.name} />
              )}
              {ride.payment_method === "card" && ["arriving", "in_progress"].includes(ride.status) && (
                <Row gap={10} style={[styles.surgeNote, { backgroundColor: colors.surface }]}>
                  <Icon name="card-outline" size={18} color={colors.text} />
                  <T style={{ flex: 1, fontSize: 13 }}>
                    Pague {money(ride.fare_cents - Number(ride.coin_used_cents ?? 0))} no cartão (crédito ou débito) na maquininha do motorista.
                  </T>
                </Row>
              )}

              {ride.status === "requested" && !searchTimedOut && (
                <Card
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <ActivityIndicator color={colors.brand} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T v="caption">
                      Avisando os motoristas mais próximos. O parceiro VELO
                      confere a rota antes de aceitar.
                    </T>
                    <T v="caption" style={{ fontSize: 12 }}>
                      Procurando há {searchClock}
                      {searchElapsedS >= 60 ? " · ampliando a busca na sua região" : ""}
                    </T>
                  </View>
                </Card>
              )}

              {ride.status === "requested" && searchTimedOut && (
                <Card style={{ gap: 10, borderColor: colors.warning }}>
                  <Row gap={10}>
                    <Icon name="time-outline" size={22} color={colors.warning} />
                    <T v="h2" style={{ flex: 1 }}>Nenhum motorista aceitou ainda</T>
                  </Row>
                  <T v="caption" style={{ fontSize: 14, lineHeight: 20 }}>
                    Estamos no piloto e pode não haver motorista livre agora na
                    sua região. Toque em continuar para renovar o pedido por
                    mais alguns minutos; sem renovação, ele expira sozinho e
                    não trava sua conta. Você também pode ajustar ou cancelar
                    sem custo.
                  </T>
                  <Button
                    title="Continuar procurando"
                    icon="search-outline"
                    onPress={async () => {
                      const { error } = await supabase.rpc("renew_ride_request", { p_ride_id: ride.id });
                      if (error) {
                        Alert.alert("Não foi possível renovar", errorMessage(error));
                        refresh();
                        return;
                      }
                      setSearchExt({ rideId: ride.id, count: searchExtensions + 1 });
                      refresh();
                    }}
                  />
                  <Row>
                    <Button
                      title="Ajustar corrida"
                      variant="secondary"
                      size="md"
                      style={{ flex: 1 }}
                      loading={cancelBusy}
                      onPress={cancelAndAdjust}
                    />
                    <Button
                      title="Cancelar pedido"
                      variant="ghost"
                      size="md"
                      style={{ flex: 1 }}
                      loading={cancelBusy}
                      onPress={() => doCancel("Sem motorista no momento")}
                    />
                  </Row>
                </Card>
              )}

              {ride.driver && (
                <Card style={{ gap: 12 }}>
                  {/* Pacote 40: tempo de chegada em destaque */}
                  {driverEta && (
                    <Row gap={8} style={styles.etaBar}>
                      <Icon name={ride.status === "in_progress" ? "flag-outline" : "car-sport-outline"} size={18} color={colors.ctaText} />
                      <T style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.ctaText }}>{driverEta}</T>
                    </Row>
                  )}
                  <Row gap={12}>
                    <PhotoAvatar name={ride.driver.name} path={ride.driver.photo_path} size={56} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <T v="strong" numberOfLines={1} style={{ fontSize: 16 }}>
                        {ride.driver.name.split(" ")[0]}
                      </T>
                      <Row gap={4}>
                        <Icon name="star" size={13} color={colors.star} />
                        <T v="caption" numberOfLines={1}>
                          {Number(ride.driver.rating).toFixed(1).replace(".", ",")}
                          {ride.driver.rating_count ? ` (${ride.driver.rating_count})` : ""}
                          {ride.driver.rides != null ? ` · ${ride.driver.rides} ${ride.driver.rides === 1 ? "corrida" : "corridas"}` : ""}
                        </T>
                      </Row>
                      {ride.driver.since && (
                        <T v="caption" style={{ fontSize: 12 }} numberOfLines={1}>
                          Na VELO desde {new Date(ride.driver.since).toLocaleDateString("pt-BR", { month: "short", year: "numeric" })}
                        </T>
                      )}
                    </View>
                  </Row>
                  {ride.driver.vehicle && (
                    <Row gap={12} style={styles.carRow}>
                      <Icon name={ride.category === "moto" || ride.category === "entrega_moto" ? "bicycle-outline" : "car-outline"} size={22} color={colors.text} />
                      <View style={{ flex: 1 }}>
                        <T v="strong" numberOfLines={1} style={{ fontSize: 15 }}>
                          {ride.driver.vehicle.model}
                          {ride.driver.vehicle.year ? ` ${ride.driver.vehicle.year}` : ""}
                        </T>
                        <T v="caption" numberOfLines={1}>
                          {ride.driver.vehicle.color} · {categoryLabel(ride.category)}
                        </T>
                      </View>
                      <Plate plate={ride.driver.vehicle.plate} />
                    </Row>
                  )}
                  {ride.driver.vehicle && ["accepted", "arriving"].includes(ride.status) && (
                    <T v="caption" style={{ fontSize: 12 }}>
                      Confira a placa e o carro antes de entrar.
                    </T>
                  )}
                  <Row>
                    <Button
                      title="Mensagem"
                      icon="chatbubble-ellipses-outline"
                      variant="secondary"
                      size="md"
                      style={{ flex: 1 }}
                      onPress={() => router.push({ pathname: "/chat", params: { ride: ride.id } })}
                    />
                    <Button
                      title="Compartilhar"
                      icon="share-social-outline"
                      variant="secondary"
                      size="md"
                      style={{ flex: 1 }}
                      onPress={async () => {
                        const err = await shareRide(ride.id, ride.driver?.name);
                        if (err) Alert.alert("Compartilhar", err);
                      }}
                    />
                  </Row>
                  <T v="caption" style={{ textAlign: "center" }}>
                    Telefone do motorista oculto por segurança — fale pelo chat.
                  </T>
                </Card>
              )}

              <ErrorBoundary
                title="A gravação de áudio falhou"
                message="A gravação de áudio não está disponível nesta corrida. O resto do app continua normal.">
                <RideAudioRecorder rideId={ride.id} role="passenger" />
              </ErrorBoundary>

              <Card style={{ gap: 12 }}>
                <Route
                  from={shortAddress(ride.origin_address)}
                  to={shortAddress(ride.dest_address)}
                />
                <Row style={{ justifyContent: "space-between" }}>
                  <T v="caption">~{ride.est_minutes} min</T>
                  <T v="money" style={{ fontSize: 22 }}>
                    {money(ride.fare_cents)}
                  </T>
                </Row>
              </Card>

              {["requested", "accepted", "arriving"].includes(ride.status) && (
                <Button
                  title="Cancelar corrida"
                  variant="ghost"
                  size="md"
                  onPress={cancelRide}
                />
              )}
            </>
          ) : destination ? (
            /* ---------------- confirmar corrida ---------------- */
            invalidPlace ? (
              <>
                <Row gap={10}>
                  <View style={styles.destSquare} />
                  <T v="strong" numberOfLines={1} style={{ flex: 1 }}>
                    {shortAddress(destination.address)}
                  </T>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Trocar destino"
                    onPress={changeDestination}
                    hitSlop={10}
                  >
                    <T v="strong" style={{ color: colors.brand, fontSize: 14 }}>
                      Trocar
                    </T>
                  </Pressable>
                </Row>
                <Card style={{ gap: 10, borderColor: colors.warning }}>
                  <Row gap={10}>
                    <Icon name="location-outline" size={22} color={colors.warning} />
                    <T v="h2" style={{ flex: 1 }}>Local inválido</T>
                  </Row>
                  <T v="caption" style={{ fontSize: 14, lineHeight: 20 }}>
                    Um dos pontos parece fora do Brasil. Confira o endereço
                    para ver o preço — viagens entre cidades são atendidas.
                  </T>
                  <Button
                    title="Escolher outro destino"
                    variant="secondary"
                    onPress={changeDestination}
                  />
                </Card>
              </>
            ) : (
            /* Pacote 41: escolha da corrida — categorias em grupos; pagamento e
               botão ficam no rodapé fixo do painel (footer) */
            <>
              <T v="caption" style={{ textAlign: "center", fontSize: 13, marginTop: -4, color: "rgba(255,255,255,0.75)" }}>
                Escolha a categoria
              </T>
              {fareRows.length ? (
                <CategoryGroups fares={fareRows} selected={category} onSelect={setCategory} part="top" onBlue />
              ) : (
                <ActivityIndicator color="#00C490" />
              )}
              {Number(chosen?.surge_cents ?? 0) > 0 && (
                <Row gap={8} style={[styles.surgeNote, { backgroundColor: "rgba(245,165,36,0.18)", borderWidth: 1, borderColor: "rgba(245,165,36,0.4)" }]}>
                  <Icon name="flash" size={16} color="#FFD28A" />
                  <T style={{ flex: 1, fontSize: 13, color: "#FFD28A" }}>
                    Alta procura agora: inclui +{money(Number(chosen!.surge_cents))} que vai para o motorista.
                  </T>
                </Row>
              )}
            </>
            )
          ) : (
            /* ---------------- para onde? ---------------- */
            <>
              <T v="title" style={{ color: "#FFFFFF" }}>Para onde vamos?</T>
              <T v="caption" style={{ color: colors.darkMuted }}>
                {cars.length
                  ? `${cars.length} ${cars.length === 1 ? "carro livre" : "carros livres"} por perto · o mais próximo a ~${nearestMin} min`
                  : "Procurando carros por perto…"}
              </T>
              <Pressable
                onPress={openPlanner}
                accessibilityRole="button"
                accessibilityLabel="Para onde? Abrir planejamento da viagem"
                style={({ pressed }) => [styles.whereBar, pressed && { opacity: 0.85 }]}
              >
                <Icon name="search" size={22} color={colors.text} />
                <T style={styles.whereTxt}>Para onde?</T>
                <View style={styles.nowChip}>
                  <Icon name="time-outline" size={16} color={colors.text} />
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>Agora</T>
                </View>
              </Pressable>
              <Row gap={8}>
                <View style={[styles.originDot]} />
                <T v="caption" numberOfLines={1} style={{ flex: 1, color: colors.darkMuted }}>
                  Embarque:{" "}
                  {origin ? shortAddress(origin.address) : "obtendo sua localização…"}
                </T>
              </Row>
              {recent.slice(0, 3).map((r) => (
                <Pressable
                  key={`${r.lat},${r.lng}`}
                  accessibilityRole="button"
                  onPress={() => {
                    if (!isValidBrazilPlace(r)) {
                      Alert.alert("Local inválido", "Esse destino salvo parece fora do Brasil.");
                      return;
                    }
                    setStops([]);
                    setDestination(r);
                  }}
                  style={({ pressed }) => [styles.result, pressed && { backgroundColor: "rgba(255,255,255,0.14)" }]}
                >
                  <View style={styles.resultIcon}>
                    <Icon name="time-outline" size={18} color={colors.text} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <T v="strong" numberOfLines={1} style={{ color: "#FFFFFF" }}>
                      {r.address.split(",")[0]}
                    </T>
                    <T v="caption" numberOfLines={1} style={{ color: colors.darkMuted }}>
                      {origin ? `${kmLabel(kmBetween(origin, r))} · ` : ""}
                      {r.address.split(",").slice(1, 3).join(",").trim()}
                    </T>
                  </View>
                </Pressable>
              ))}
              {recent.length === 0 && (
                <T v="caption" style={{ fontSize: 12, color: colors.darkMuted }}>
                  Dica: toque e segure no mapa para marcar o destino.
                </T>
              )}
              <T v="caption" style={{ fontSize: 12, color: colors.darkMuted }}>
                Viagens entre cidades são atendidas quando há motorista por perto.
              </T>
            </>
          )}
        </View>
      </DraggableSheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  coinNote: { backgroundColor: colors.brandBg, borderRadius: 12, padding: 10, alignItems: "flex-start" },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  // Pacote 39: botões redondos com aparência Liquid Glass
  menuBtn: { ...glassCircle, width: 46, height: 46, borderRadius: 23 },
  etaBar: { backgroundColor: colors.cta, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10 },
  carRow: { backgroundColor: colors.bg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 10 },
  surgeNote: { backgroundColor: colors.warningBg, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 8 },
  cancelChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.dangerBg,
  },
  destSquare: { width: 10, height: 10, backgroundColor: colors.ink, borderRadius: 2 },
  stopDot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: colors.ink, marginLeft: 1 },
  whereBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingLeft: 18,
    paddingRight: 8,
    height: 56,
  },
  whereTxt: { flex: 1, fontFamily: fonts.bold, fontSize: 20, color: colors.text },
  nowChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.bg,
    borderRadius: 999,
    paddingHorizontal: 12,
    height: 40,
  },
  hello: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    ...glassCircle,
    width: undefined,
    justifyContent: "flex-start",
    borderRadius: 999,
    paddingLeft: 10,
    paddingRight: 16,
    height: 46,
    flexShrink: 1,
  },
  result: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 12,
  },
  resultIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  originDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.brand,
  },

  routeTop: { position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 6 },
});

/** Distância em linha reta (km). */
function distKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
