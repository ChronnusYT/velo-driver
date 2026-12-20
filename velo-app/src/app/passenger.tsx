import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Linking,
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
import { BenefitBadge, GuaranteeCard } from "@/components/benefit-guarantee";
import { RideMap } from "@/components/ride-map";
import { PickupConfirm } from "@/components/pickup-confirm";
import {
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
import { getCurrentPosition, PERM_DENIED_MSG, reverseGeocode } from "@/lib/geo";
import { fetchRouteVia, type RoutePlan } from "@/lib/route";
import { errorMessage, settle, supabase } from "@/lib/supabase";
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
 * - Pacote 53: sem trava de pedido anterior. Busca retomada mostra
 *   continuar procurando (renova), "Pedir outra corrida" (cancela o
 *   pedido anterior e libera planejar outra) e cancelar bem visível;
 *   corrida com motorista retoma direto nela (avaliação pendente não
 *   esconde), cancelar em todos os estados e nada de erro seco
 *   "já tem uma corrida em andamento". Carros por perto andando no
 *   mapa e tempo/horário de chegada no embarque, no destino e na
 *   estimativa. O servidor (Velo 55) substitui o pedido sem
 *   motorista ao pedir de novo; corrida aceita continua bloqueando
 *   lá e aqui vira tela da corrida ativa, não erro seco.
 */
/** Categorias que podem ser pedidas mesmo sem motorista por perto no momento. */
const BASE_CATEGORIES = ["carro", "moto"];
const EMPTY_CARS: NearbyCar[] = [];

/** Velo 60: "chuva +30%" -> "Está chovendo"; motivos em linguagem humana. */
export function dynamicReasonText(reasons?: string[] | null): string {
  const labels = (reasons ?? []).map((r) => {
    const s = String(r).toLowerCase();
    if (s.includes("chuva")) return "Está chovendo";
    if (s.includes("pico")) return "Horário de pico";
    if (s.includes("feriado") || s.includes("festa")) return "Feriado/festa";
    if (s.includes("evento")) return "Evento na cidade";
    if (s.includes("poucos motoristas")) return "Alta procura";
    return String(r).replace(/\s*\+\d+%$/, "");
  });
  return labels.length ? [...new Set(labels)].join(" · ") : "Alta procura agora";
}

/** Ícone de cada categoria (Velo 37: categorias novas). */

export default function PassengerHome() {
  const { session, profile } = useAuth();
  const { ride, finishedRide, clearFinished, refresh } = useActiveRide(
    session?.user.id,
    "passenger",
  );

  const [origin, setOrigin] = useState<Place | null>(null);
  // Pacote 55: posição real do aparelho, separada do embarque. O
  // embarque padrão SEGUE o GPS; só para de seguir quando o usuário
  // escolhe outro embarque de propósito no planejamento. Antes o
  // embarque era lido uma única vez ao abrir e um ponto antigo (ex.:
  // outra cidade, vindo do planejamento) ficava preso para sempre.
  const [myPos, setMyPos] = useState<Place | null>(null);
  const originManual = useRef(false);
  // altura visível da barra de baixo (o mapa centraliza acima dela)
  const [sheetVisible, setSheetVisible] = useState(260);
  const [destination, setDestination] = useState<Place | null>(null);
  // paradas no caminho (até 2), vindas da tela "Planeje sua viagem" (Velo 23)
  const [stops, setStops] = useState<Place[]>([]);
  const destinationRef = useRef<Place | null>(null);
  useEffect(() => {
    destinationRef.current = destination;
  }, [destination]);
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
  // Pacote 59: erro da estimativa aparece na tela (antes o spinner girava
  // para sempre) com "Tentar de novo"; fareRetry refaz a chamada.
  const [faresError, setFaresError] = useState<{ key: string; msg: string } | null>(null);
  const [fareRetry, setFareRetry] = useState(0);
  const [fetchedCars, setCars] = useState<NearbyCar[]>([]);
  // Pacote 61: lista visível derivada no render (sem setState síncrono
  // no efeito — lint react-hooks/set-state-in-effect). Sem origem ou
  // com corrida aceita, nenhum carro livre aparece.
  const cars =
    origin && (!ride || ride.status === "requested") ? fetchedCars : EMPTY_CARS;
  const [busy, setBusy] = useState(false);
  // Pacote 58: etapa "Confirme o local de embarque" (padrão 99):
  // abre sozinha depois de escolher o destino, antes das categorias.
  // pickupOk guarda a viagem (embarque+destino) já confirmada.
  const [pickupOk, setPickupOk] = useState<string | null>(null);
  const [pickupEdit, setPickupEdit] = useState(false);
  // Pacote 62 (Bug 1, item 5): a chave da confirmação não leva mais as
  // coordenadas (cada ajuste remontava a tela e o mapa). Só remonta quando
  // o embarque volta da busca por texto.
  const [pickupNonce, setPickupNonce] = useState(0);
  const [posAgeMin, setPosAgeMin] = useState(0);
  const locWarned = useRef(false);
  const [centerSignal, setCenterSignal] = useState(0);

  // posição atual = embarque (Pacote 55: atualiza ao abrir e ao
  // voltar para o app; embarque escolhido à mão não é sobrescrito,
  // e é confirmado na etapa "Confirme o local de embarque" (Pacote 58))
  useEffect(() => {
    let alive = true;
    const refreshPos = () => {
      getCurrentPosition()
        .then(async ({ ageMs, ...pos }) => {
          if (!alive) return;
          // Pacote 62: posição velha (última conhecida) vira aviso de idade
          setPosAgeMin(ageMs != null && ageMs > 2 * 60000 ? Math.round(ageMs / 60000) : 0);
          // Pacote 60: a posição vale na hora (embarque e mapa); o endereço
          // chega depois. Antes tudo esperava o endereço e, se o serviço
          // demorasse, o embarque nunca era definido.
          // Pacote 62 (Bug 1, item 7): o endereço já conhecido nunca volta
          // a ficar vazio ao voltar para o app; fica o último válido até
          // chegar um novo (antes alternava endereço → vazio → endereço).
          const keep = (prev: Place | null) => ({ ...pos, address: prev?.address ?? "" });
          setMyPos((prev) => keep(prev));
          // Pacote 59: com destino escolhido o embarque fica fixo (foi
          // confirmado no mapa); o GPS só move o embarque na tela inicial.
          // Pacote 60: exceto se ainda não há embarque nenhum.
          setOrigin((prev) => (!prev || (!originManual.current && !destinationRef.current) ? keep(prev) : prev));
          const address = (await reverseGeocode(pos.lat, pos.lng)).trim();
          if (!alive || !address) return;
          const place = { ...pos, address };
          setMyPos(place);
          setOrigin((prev) => (prev && prev.lat === pos.lat && prev.lng === pos.lng ? place : prev));
        })
        .catch((e) => {
          if (!alive) return;
          // Pacote 62: um aviso por abertura do app (antes repetia a cada
          // retorno) e, com a permissão negada, botão para os Ajustes. O
          // embarque continua podendo ser escolhido pela busca.
          if (locWarned.current) return;
          locWarned.current = true;
          const msg = errorMessage(e);
          if (msg === PERM_DENIED_MSG) {
            Alert.alert(
              "Localização desligada",
              "Permita a localização nos Ajustes para o embarque sair automático. Você também pode digitar o endereço de embarque na busca.",
              [
                { text: "Agora não", style: "cancel" },
                { text: "Abrir Ajustes", onPress: () => void Linking.openSettings() },
              ],
            );
          } else {
            Alert.alert("Localização", `${msg} Você também pode digitar o endereço de embarque na busca.`);
          }
        });
    };
    refreshPos();
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") refreshPos();
    });
    return () => {
      alive = false;
      app.remove();
    };
  }, []);

  // volta da tela "Planeje sua viagem": aplica embarque, paradas e destino escolhidos.
  // Pacote 53 (sem trava): se ainda havia um pedido só procurando
  // motorista, planejar outra viagem cancela o pedido anterior sem
  // bloquear; se já há motorista a caminho/em viagem, a viagem nova
  // não entra e o passageiro volta para a corrida ativa com a
  // explicação — nunca o erro seco de "corrida em andamento".
  const handledDraft = useRef(0);
  useEffect(() => {
    if (!draft.destination || handledDraft.current === draft.version) return;
    handledDraft.current = draft.version;
    const planned = draft;
    let alive = true;
    (async () => {
      if (ride?.status === "requested") {
        const ok = await tryCancel(ride.id, "Desistiu antes do aceite");
        if (!alive) return;
        if (!ok) {
          refresh();
          Alert.alert(
            "Confira sua corrida atual",
            "Não foi possível liberar o pedido anterior agora. Se um motorista aceitou, sua corrida está logo abaixo; senão, toque em \u201CPedir outra corrida\u201D na tela de busca.",
          );
          return;
        }
        refresh();
      } else if (ride) {
        clearTripDraft();
        Alert.alert(
          "Você já tem um motorista a caminho",
          "Termine ou cancele a corrida atual para pedir outra. Ela está logo abaixo, com o botão de cancelar.",
        );
        return;
      }
      if (!alive) return;
      if (planned.origin) {
        // embarque vindo do planejamento é escolha do usuário, mas
        // se for igual à posição atual volta a seguir o GPS
        originManual.current = !(myPos && kmBetween(planned.origin, myPos) < 0.5);
        setOrigin(planned.origin);
        setPickupNonce((n) => n + 1);
      }
      setStops(planned.stops);
      setDestination(planned.destination);
      setRecent(getRecentPlaces());
    })();
    return () => {
      alive = false;
    };
    // ride entra pela leitura do momento em que a viagem volta do
    // planejamento; handledDraft impede reaplicar a mesma viagem
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Pacote 58: chave da viagem; trocar destino (ou embarque por fora)
  // pede a confirmação do embarque de novo.
  const tripKey =
    origin && destination
      ? `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`
      : null;
  const pickupStep = !ride && !!tripKey && !!origin && (pickupOk !== tripKey || pickupEdit);
  function confirmPickup(place: Place) {
    if (!isValidBrazilPlace(place)) {
      Alert.alert("Local inválido", "Esse ponto parece fora do Brasil. Arraste o mapa e tente de novo.");
      return;
    }
    originManual.current = !(myPos && kmBetween(place, myPos) < 0.05);
    setOrigin(place);
    setPickupOk(tripKey);
    setPickupEdit(false);
  }
  function pickupBack() {
    // veio do "Alterar" nas categorias: só fecha; senão volta para a busca
    if (pickupEdit && pickupOk === tripKey) {
      setPickupEdit(false);
      return;
    }
    setPickupEdit(false);
    changeDestination();
  }
  function pickupSearch() {
    setPickupEdit(false);
    if (origin) setTripDraft({ origin, stops, destination });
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
    // Pacote 59: sem resposta em 20 s vira erro visível (com "Tentar de novo")
    const slow = setTimeout(() => {
      if (alive) setFaresError({ key, msg: "O servidor demorou para responder." });
    }, 20000);
    supabase
      // Velo 60: v5 = v4 + motivos/multiplicador da dinâmica.
      .rpc("estimate_fares_v5", { ...args, p_stops: stops, p_route_km: routeKm, p_route_minutes: routeMin })
      .then(async ({ data, error }) => {
        if (error && (error.code === "PGRST202" || /estimate_fares_v5|PGRST202|function/i.test(error.message))) {
          ({ data, error } = await supabase.rpc("estimate_fares_v4", { ...args, p_stops: stops, p_route_km: routeKm, p_route_minutes: routeMin }));
        }
        if (error && (error.code === "PGRST202" || /estimate_fares_v4|PGRST202|function/i.test(error.message))) {
          ({ data, error } = await supabase.rpc("estimate_fares_v3", { ...args, p_stops: stops }));
        }
        if (error && !stops.length) ({ data, error } = await supabase.rpc("estimate_fares_v2", args));
        if (error && !stops.length) ({ data, error } = await supabase.rpc("estimate_fares", args));
        clearTimeout(slow);
        if (!alive) return;
        if (!error && Array.isArray(data) && data.length) {
          setFaresState({ key, list: data as CategoryFare[] });
          setFaresError(null);
        } else {
          setFaresError({
            key,
            msg: error ? `${error.message}${error.code ? ` (${error.code})` : ""}` : "Nenhuma categoria disponível para esse trajeto.",
          });
        }
      }, (e: unknown) => {
        clearTimeout(slow);
        if (alive) setFaresError({ key, msg: errorMessage(e) });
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
      clearTimeout(slow);
    };
    // routeKm/routeMin nas dependências: quando a rota real chega (ou
    // muda de verdade), re-estima já com a dica; a guarda routeKey
    // continua valendo para não mostrar preço de outra rota.
  }, [origin, destination, stops, routeKey, invalidPlace, routeKm, routeMin, fareRetry]);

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
    if (!origin || (ride && ride.status !== "requested")) {
      // corrida aceita/em viagem: a lista visível é derivada vazia
      // no render (Pacote 61), sem limpar estado aqui.
      return;
    }
    let alive = true;
    const load = () =>
      supabase.rpc("nearby_drivers", { p_lat: origin.lat, p_lng: origin.lng }).then(({ data, error }) => {
        // erro ou lista vazia limpa na hora (sem carro fantasma);
        // entre atualizações o mapa interpola o movimento (Pacote 53)
        if (alive) setCars(error ? [] : ((data as NearbyCar[]) ?? []));
      });
    load();
    const t = setInterval(load, 30000);
    // voltou para o app: posição velha não fica na tela esperando o
    // próximo ciclo de 30 s
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") load();
    });
    return () => {
      alive = false;
      clearInterval(t);
      app.remove();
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
    if (!isValidBrazilPlace(p)) {
      Alert.alert("Local inválido", "Esse ponto parece fora do Brasil. Marque um destino no Brasil.");
      return;
    }
    // Pacote 53 (sem trava): marcar outro destino com pedido só
    // procurando motorista cancela o pedido anterior e segue; com
    // motorista a caminho/em viagem, explica e mostra a corrida
    // ativa (que já está na tela), sem erro seco.
    if (ride?.status === "requested") {
      const ok = await tryCancel(ride.id, "Desistiu antes do aceite");
      refresh();
      if (!ok) {
        Alert.alert(
          "Confira sua corrida atual",
          "Não foi possível liberar o pedido anterior agora. Se um motorista aceitou, sua corrida está logo abaixo.",
        );
        return;
      }
    } else if (ride) {
      Alert.alert(
        "Você já tem um motorista a caminho",
        "Termine ou cancele a corrida atual para pedir outra. Ela está logo abaixo, com o botão de cancelar.",
      );
      return;
    }
    setDestination({ ...p, address: await reverseGeocode(p.lat, p.lng) });
  }

  async function requestRide(alreadyRetried = false) {
    if (!origin || !destination) return;
    if (invalidPlace) {
      Alert.alert("Local inválido", "Confira embarque e destino: um dos pontos parece fora do Brasil.");
      return;
    }
    // Pacote 53 (sem trava): com motorista a caminho/em viagem não
    // pede outra — explica e leva para a corrida ativa. Com pedido
    // só procurando motorista, pede direto: o servidor (Velo 55)
    // cancela o anterior e cria o novo, sem erro para o usuário.
    if (ride && ride.status !== "requested") {
      setDestination(null);
      setStops([]);
      clearTripDraft();
      refresh();
      Alert.alert(
        "Você já tem um motorista a caminho",
        "Termine ou cancele a corrida atual para pedir outra. Ela está logo abaixo, com o botão de cancelar.",
      );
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
    // Pacote 62 (B13): settle() nunca lança — falha de rede vira erro e o
    // botão "Solicitar" sempre para de girar
    let { data: created, error } = (await settle(supabase.rpc("request_ride_v4", {
      ...base,
      p_category: category,
      p_stops: stops,
      p_route_km: routeKm,
      p_route_minutes: routeMin,
    }))) as { data: unknown; error: { message: string; code?: string } | null };
    if (error && (error.code === "PGRST202" || /request_ride_v4|PGRST202|function/i.test(error.message))) {
      ({ data: created, error } = await settle(supabase.rpc("request_ride_v3", { ...base, p_category: category, p_stops: stops })));
    }
    // servidor sem o Velo 23 (paradas): pede pela v2, só se não houver parada
    if (error && /request_ride_v3|PGRST202|function/i.test(error.message) && !stops.length) {
      ({ data: created, error } = await settle(supabase.rpc("request_ride_v2", { ...base, p_category: category })));
    }
    // servidor ainda sem a Velo 11: pede como Carro pela função antiga
    if (error && /request_ride_v2|PGRST202|function/i.test(error.message) && category === "carro") {
      ({ data: created, error } = await settle(supabase.rpc("request_ride", base)));
    }
    setBusy(false);
    // Pacote 53: "já tem uma corrida em andamento" nunca aparece seco.
    // Se a corrida ativa é só um pedido sem motorista (servidor ainda
    // sem o Velo 55), cancela o anterior e repete o pedido uma vez;
    // se há motorista, recarrega e mostra a corrida ativa explicando.
    if (error && /já tem uma corrida|corrida em andamento/i.test(error.message)) {
      const { data: active } = await supabase.rpc("get_active_ride");
      const activeRide = active as { id?: string; status?: string } | null;
      if (activeRide?.status === "requested" && activeRide.id && !alreadyRetried) {
        const ok = await tryCancel(activeRide.id, "Desistiu antes do aceite");
        if (ok) return requestRide(true);
      }
      setDestination(null);
      setStops([]);
      clearTripDraft();
      refresh();
      return Alert.alert(
        activeRide?.status === "requested"
          ? "Você já tem um pedido procurando motorista"
          : "Você já tem um motorista a caminho",
        activeRide?.status === "requested"
          ? "Ele está logo abaixo: continue procurando, peça outra corrida ou cancele o pedido — sem trava."
          : "Termine ou cancele a corrida atual para pedir outra. Ela está logo abaixo, com o botão de cancelar.",
      );
    }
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
  // Pacote 62 (B15): o relógio conta do estado real do pedido — o servidor
  // renova requested_at ao "Continuar procurando" e quando o motorista
  // desiste (Velo 53). Sem a coluna (servidor antigo), usa created_at e as
  // renovações contadas no app.
  const searchFrom = ride ? (ride.requested_at ?? ride.created_at) : null;
  const searchExtUsed = ride?.requested_at ? 0 : searchExtensions;
  const searchElapsedS = searching && searchFrom
    ? Math.max(0, Math.floor((Date.now() - new Date(searchFrom).getTime()) / 1000))
    : 0;
  const searchTimedOut = searching && searchElapsedS >= SEARCH_LIMIT_S * (searchExtUsed + 1);
  // Pacote 62 (Bug 2): 0–60 s procurando; 60–180 s "ainda procurando"
  const searchSlow = searching && !searchTimedOut && searchElapsedS - SEARCH_LIMIT_S * searchExtUsed >= 60;

  // Pacote 62 (B15): pedido que expirou sozinho (10 min sem motorista) não
  // some em silêncio — avisa e devolve o destino para pedir de novo.
  const lastRequested = useRef<typeof ride>(null);
  useEffect(() => {
    if (ride?.status === "requested") {
      lastRequested.current = ride;
      return;
    }
    const prev = lastRequested.current;
    if (!prev || ride) return;
    lastRequested.current = null;
    let alive = true;
    supabase
      .from("rides")
      .select("status, cancel_reason")
      .eq("id", prev.id)
      .maybeSingle()
      .then(
        ({ data }) => {
          const r = data as { status?: string; cancel_reason?: string | null } | null;
          if (!alive || r?.status !== "cancelled" || r.cancel_reason !== "sem_motorista_expirado") return;
          setDestination({ lat: prev.dest_lat, lng: prev.dest_lng, address: prev.dest_address });
          setStops(prev.stops ?? []);
          if (prev.category) setCategory(prev.category);
          setPayment(prev.payment_method);
          Alert.alert(
            "Pedido expirado",
            "Nenhum motorista aceitou em 10 minutos, então o pedido foi encerrado sem custo. O destino continua preenchido para você pedir de novo.",
          );
        },
        () => {},
      );
    return () => {
      alive = false;
    };
  }, [ride]);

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
  // Figma 19/12: vibração curta quando um motorista aceita (o cartão dele sobe no topo)
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const st = ride?.status ?? null;
    if (lastStatus.current === "requested" && st === "accepted" && prefs.vibrate) Vibration.vibrate(200);
    lastStatus.current = st;
  }, [ride?.status, prefs.vibrate]);
  function cancelRide() {
    if (!ride) return;
    // procurando motorista: cancela direto, sem motivo
    if (ride.status === "requested") {
      return Alert.alert("Parar de procurar?", "Seu pedido será cancelado.", [
        { text: "Continuar procurando", style: "cancel" },
        { text: "Cancelar pedido", style: "destructive", onPress: () => doCancel("Desistiu antes do aceite") },
      ]);
    }
    // aceita, a caminho ou em viagem: folha de motivos (Pacote 53:
    // cancelar visível em todos os estados, inclusive em viagem)
    setCancelOpen(true);
  }
  /** Cancela pela RPC existente; devolve se deu certo (sem alerta). */
  async function tryCancel(rideId: string, reason: string): Promise<boolean> {
    setCancelBusy(true);
    let { error } = await supabase.rpc("cancel_ride_v2", { p_ride_id: rideId, p_reason: reason });
    if (error && /cancel_ride_v2|PGRST202/i.test(error.message)) {
      ({ error } = await supabase.rpc("cancel_ride", { p_ride_id: rideId, p_reason: reason }));
    }
    setCancelBusy(false);
    return !error;
  }
  async function doCancel(reason: string): Promise<boolean> {
    if (!ride) return false;
    const ok = await tryCancel(ride.id, reason);
    if (!ok) {
      // em viagem o servidor ainda não aceita cancelar pelo app:
      // explica o caminho em vez de só mostrar o erro do banco
      if (ride.status === "in_progress") {
        Alert.alert(
          "Corrida em andamento",
          "Para encerrar agora, peça ao motorista para parar num local seguro. Se algo estiver errado, use o botão de emergência no topo da tela ou fale pelo chat.",
        );
      } else {
        Alert.alert("Não foi possível cancelar", "Confira sua conexão e tente de novo. Sua corrida continua logo abaixo.");
      }
      refresh();
      return false;
    }
    setCancelOpen(false);
    refresh();
    return true;
  }
  // Pacote 53: "Pedir outra corrida" na busca — cancela o pedido
  // anterior (sem confirmação travante: o botão já diz o que faz) e
  // abre o planejamento de outra viagem na hora.
  async function requestAnotherRide() {
    if (!ride || ride.status !== "requested") return;
    const ok = await tryCancel(ride.id, "Desistiu antes do aceite");
    if (!ok) {
      refresh();
      Alert.alert(
        "Confira sua corrida atual",
        "Não foi possível liberar o pedido anterior agora. Se um motorista aceitou, sua corrida está logo abaixo, com o botão de cancelar.",
      );
      return;
    }
    setDestination(null);
    setStops([]);
    clearTripDraft();
    await refresh();
    openPlanner();
  }
  // Pacote 53: continuar procurando renova o pedido (renew_ride_request
  // do Pacote 51) — vale na busca normal e na busca expirada.
  async function keepSearching() {
    if (!ride || ride.status !== "requested") return;
    const { error } = await supabase.rpc("renew_ride_request", { p_ride_id: ride.id });
    if (error) {
      Alert.alert(
        "Não foi possível renovar",
        "Confira sua corrida atual logo abaixo: se um motorista aceitou, ela já mudou; senão, peça outra corrida ou cancele o pedido.",
      );
      refresh();
      return;
    }
    setSearchExt({ rideId: ride.id, count: searchExtensions + 1 });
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
    const ok = await doCancel("Sem motorista no momento");
    if (ok && trip) {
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
  const { plan: ridePlan, nav: rideNav } = useNavigation(rideTarget, liveDriver, false);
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
  // Pacote 62 (B17): idade da posição do motorista — quando ela para de
  // mudar por mais de 1 min, a folha mostra "atualizada há X min" (sem
  // alarmar; nenhuma chamada nova ao servidor, só um relógio local).
  const driverPosAt = useRef(0);
  const [driverPosStaleMin, setDriverPosStaleMin] = useState(0);
  const tracking = ride?.status === "accepted" || ride?.status === "arriving" || ride?.status === "in_progress";
  useEffect(() => {
    driverPosAt.current = Date.now();
    const t = setTimeout(() => setDriverPosStaleMin(0), 0);
    return () => clearTimeout(t);
  }, [driverPos?.lat, driverPos?.lng]);
  useEffect(() => {
    if (!tracking) return;
    const t = setInterval(() => {
      const min = driverPosAt.current ? Math.floor((Date.now() - driverPosAt.current) / 60000) : 0;
      setDriverPosStaleMin(min);
    }, 30000);
    return () => clearInterval(t);
  }, [tracking]);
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

  // Pacote 53: tempo RESTANTE até o embarque (aceita/a caminho) ou
  // até o desembarque (em viagem), com horário previsto. Antes o
  // texto usava a duração TOTAL da rota buscada uma vez e nunca
  // descontava o trecho já percorrido. Agora usa a distância
  // restante da navegação (rideNav.remaining, atualizada a cada
  // posição do motorista) proporcional à duração da rota; sem rota,
  // distância em linha reta x 1,3 a 25 km/h. Sem polling novo: a
  // posição chega pelo canal driver_pos (~10 s) e o relógio abaixo
  // só redesenha o horário a cada 30 s.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    if (!ride && !destination) return;
    const t = setInterval(() => setClockTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [ride?.id, ride?.status, destination]);
  const clockAt = (min: number) =>
    new Date(Date.now() + min * 60000).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  const driverEta = (() => {
    if (!ride || !["accepted", "arriving", "in_progress"].includes(ride.status)) return null;
    const target = ride.status === "in_progress" ? { lat: ride.dest_lat, lng: ride.dest_lng } : { lat: ride.origin_lat, lng: ride.origin_lng };
    const arrivedPickup =
      ride.status !== "in_progress" && driverPos != null && distKm(driverPos, target) < 0.08;
    if (arrivedPickup) return "O motorista chegou ao local de embarque";
    let min: number | null = null;
    if (ridePlan && rideNav && ridePlan.distance_m > 0 && ridePlan.duration_s > 0) {
      const remainingS = (rideNav.remaining / ridePlan.distance_m) * ridePlan.duration_s;
      min = Math.max(1, Math.ceil(remainingS / 60));
    } else if (driverPos) {
      min = Math.max(1, Math.ceil(((distKm(driverPos, target) * 1.3) / 25) * 60));
    }
    if (min == null) {
      return ride.status === "in_progress"
        ? "Corrida em andamento"
        : "Motorista a caminho do embarque";
    }
    return ride.status === "in_progress"
      ? `Chega em ${min} min · ${clockAt(min)}`
      : `Motorista a ${min} min do embarque · chega ${clockAt(min)}`;
  })();
  // Pacote 53: duração + horário de chegada na estimativa/escolha
  const estimateMinutes =
    chosen?.est_minutes ?? estimate?.est_minutes ?? routeMin ?? null;
  const estimateArrival =
    estimateMinutes != null && estimateMinutes > 0
      ? `${estimateMinutes} min de viagem · chega ${clockAt(estimateMinutes)}`
      : null;

  // Pacote 62 (Bug 2): detalhes da corrida. Procurando motorista eles vão
  // para a parte de "puxar para cima" da folha (o mapa fica protagonista);
  // nos outros estados continuam no corpo da folha.
  const rideDetails = ride ? (
    <>
              {Number(ride.coin_used_cents ?? 0) > 0 && (
                <Row gap={8} style={styles.coinNote}>
                  <Icon name="logo-bitcoin" size={16} color={colors.brand} />
                  <T style={{ flex: 1, fontSize: 13, color: colors.text }}>
                    {money(Number(ride.coin_used_cents))} pagos com Velo Coin. Você paga {money(ride.fare_cents - Number(ride.coin_used_cents))} ao motorista.
                  </T>
                </Row>
              )}

              <BenefitBadge />
    </>
  ) : null;
  const rideTrip = ride ? (
    <>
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
                  <T v="caption">
                    ~{ride.est_minutes} min · {paymentLabel[ride.payment_method]}
                  </T>
                  <T v="money" style={{ fontSize: 22 }}>
                    {money(ride.fare_cents)}
                  </T>
                </Row>
              </Card>
    </>
  ) : null;
  const requestedMore =
    ride?.status === "requested" ? (
      <View style={{ gap: 14 }}>
        {rideDetails}
        {rideTrip}
      </View>
    ) : undefined;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior="padding"
    >
      <View style={{ flex: 1 }}>
        {/* Pacote 62 (Bug 1, item 6): um mapa por vez. Com a confirmação de
            embarque aberta (ela tem o próprio mapa) o principal sai da tela,
            junto com a animação dos carros a cada 100 ms. Destino, categoria
            e preço ficam no estado desta tela e voltam intactos. */}
        {!pickupStep && (
          <RideMap
            origin={mapOrigin}
            destination={mapDest}
            driver={driverPos}
            route={mapRoute}
            cars={!ride || ride.status === "requested" ? cars : null}
            // Figma 19/12 (padrão Uber/99): radar pulsando no ponto de embarque enquanto procura motorista
            radar={ride?.status === "requested" ? { lat: ride.origin_lat, lng: ride.origin_lng } : undefined}
            look={prefs.mapType}
            onLongPress={chooseOnMap}
            stops={ride ? (ride.stops ?? []) : stops}
            bottomInset={sheetVisible + 16}
            centerSignal={centerSignal}
            centerPoint={myPos ?? origin}
          />
        )}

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
        {/* Pacote 57: centralizar na minha posição */}
        {!pickupStep && (
          <Pressable
            onPress={() => setCenterSignal((n) => n + 1)}
            accessibilityRole="button"
            accessibilityLabel="Centralizar mapa na minha localização"
            style={[styles.centerBtn, { bottom: sheetVisible + 16 }]}
          >
            <Icon name="locate" size={24} color={colors.brand} />
          </Pressable>
        )}
      </View>

      <DraggableSheet
        variant="blue"
        onVisibleHeight={setSheetVisible}
        // Pacote 62 (Bug 2): procurando não abre a folha sozinho (fica baixa);
        // o cartão de decisão após 180 s abre.
        expandWhen={ride?.status === "requested" ? (searchTimedOut ? "busca-sem-motorista" : null) : (ride?.status ?? null)}
        hint={ride?.status === "requested" && !searchTimedOut ? "Puxe para cima para ver a corrida" : undefined}
        more={
          requestedMore ??
          (choosing && fareRows.some((f) => f.active && !["carro", "moto"].includes(f.category)) ? (
            <CategoryGroups fares={fareRows} selected={category} onSelect={setCategory} part="rest" onBlue />
          ) : undefined)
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
          {/* Pacote 53: corrida ativa tem precedência sobre a avaliação
              pendente — ela nunca esconde a corrida nem o cancelar */}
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
                  <T v="h2" style={{ flex: 1, color: "#FFFFFF" }}>
                    {ride.status === "requested"
                      ? searchTimedOut
                        ? "Nenhum motorista aceitou ainda"
                        : searchSlow
                          ? "Ainda procurando"
                          : "Procurando um motorista perto de você…"
                      : statusLabel[ride.status]}
                  </T>
                  {/* Pacote 53: cancelar visível em TODOS os estados
                      (busca, aceita, a caminho e em viagem) */}
                  {/* Pacote 62 (B16): em viagem o servidor não cancela; o botão
                      não promete o que não faz e vira "Ajuda" */}
                  {ride.status === "in_progress" ? (
                    <Pressable
                      onPress={() => router.push("/suporte")}
                      accessibilityRole="button"
                      accessibilityLabel="Ajuda com esta corrida"
                      hitSlop={8}
                      style={styles.cancelChip}
                    >
                      <Icon name="help-circle-outline" size={16} color={colors.text} />
                      <T style={{ color: colors.text, fontFamily: fonts.semibold, fontSize: 13 }}>Ajuda</T>
                    </Pressable>
                  ) : (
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
                  )}
                </Row>
                <CancelSheet
                  visible={cancelOpen}
                  title="Por que você quer cancelar?"
                  warning={
                    ride.status === "arriving"
                      ? "O motorista já está no local de embarque. Ele será avisado na hora."
                      : "O motorista será avisado na hora."
                  }
                  reasons={PASSENGER_REASONS}
                  busy={cancelBusy}
                  onClose={() => setCancelOpen(false)}
                  onConfirm={doCancel}
                />
                {/* Pacote 62 (Bug 2): procurando = folha baixa, uma linha de
                    status + apoio curto + barra fina; sem relógio, sem texto de
                    problema, sem botões grandes (cancelar fica no chip) */}
                {ride.status === "requested" && !searchTimedOut ? (
                  <View style={{ gap: 10 }}>
                    <T style={{ fontSize: 14, color: "rgba(255,255,255,0.85)" }}>
                      {searchSlow ? "No piloto, pode demorar um pouco mais." : "Ele vê a rota e o ganho antes de aceitar."}
                    </T>
                    <SearchProgress />
                    {searchSlow && (
                      <Pressable
                        onPress={cancelAndAdjust}
                        disabled={cancelBusy}
                        accessibilityRole="button"
                        accessibilityLabel="Ajustar corrida"
                        hitSlop={8}
                        style={{ alignSelf: "flex-start", paddingVertical: 4 }}
                      >
                        <T style={{ fontSize: 14, fontFamily: fonts.semibold, color: "#00C490" }}>Ajustar corrida</T>
                      </Pressable>
                    )}
                  </View>
                ) : ride.status !== "requested" ? (
                  <RideSteps status={ride.status} />
                ) : null}
                {/* Pacote 53: tempo + horário de chegada em destaque no
                    topo da folha (antes ficava dentro do cartão do
                    motorista, fácil de ficar escondido ao recolher) */}
                {driverEta && (
                  <Row gap={8} style={styles.etaBar}>
                    <Icon
                      name={ride.status === "in_progress" ? "flag-outline" : "car-sport-outline"}
                      size={18}
                      color={colors.ctaText}
                    />
                    <T style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.ctaText }}>
                      {driverEta}
                    </T>
                  </Row>
                )}
                {tracking && driverPos && driverPosStaleMin >= 1 && (
                  <T style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>
                    Localização do motorista atualizada há {driverPosStaleMin} min{driverPosStaleMin >= 3 ? " · pode estar sem sinal" : ""}
                  </T>
                )}
              </View>

              {/* Melhoria 19/12: cartão do motorista logo abaixo do status,
                  como na Uber/99 — quem aceitou aparece primeiro (segurança:
                  foto, nome, carro e placa antes de qualquer outro aviso) */}
              {ride.driver && (
                <Card style={{ gap: 12 }}>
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

              {ride.verification_code && ride.code_required !== false && ["accepted", "arriving"].includes(ride.status) && (
                <RideCodeCard code={ride.verification_code} />
              )}

              {ride.status === "in_progress" && nearDest && <BelongingsReminder />}

              {ride.status !== "requested" && rideDetails}
              {["accepted", "arriving", "in_progress"].includes(ride.status) && (
                <GuaranteeCard rideId={ride.id} role="passenger" rideStatus={ride.status} />
              )}
              {ride.payment_method === "pix" && ["accepted", "arriving", "in_progress"].includes(ride.status) && ride.driver && (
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

              {/* Pacote 62 (Bug 2): depois de 180 s, cartão de decisão. "Continuar
                  procurando" só aparece aqui, porque é aqui que renova de verdade. */}
              {ride.status === "requested" && searchTimedOut && (
                <Card style={{ gap: 10, borderColor: colors.warning }}>
                  {/* o título "Nenhum motorista aceitou ainda" fica no topo da folha */}
                  <Row gap={10}>
                    <Icon name="time-outline" size={22} color={colors.warning} />
                    <T v="caption" style={{ flex: 1, fontSize: 14, lineHeight: 20 }}>
                      Continue procurando ou ajuste a corrida. Sem custo para cancelar.
                    </T>
                  </Row>
                  <Button title="Continuar procurando" icon="search-outline" onPress={keepSearching} />
                  <Button
                    title="Ajustar corrida"
                    variant="secondary"
                    size="md"
                    loading={cancelBusy}
                    onPress={cancelAndAdjust}
                  />
                  <Button
                    title="Pedir outra corrida"
                    variant="secondary"
                    size="md"
                    loading={cancelBusy}
                    onPress={requestAnotherRide}
                  />
                  <Button
                    title="Cancelar pedido"
                    variant="ghost"
                    size="md"
                    loading={cancelBusy}
                    onPress={() => doCancel("Sem motorista no momento")}
                  />
                </Card>
              )}

              {ride.status !== "requested" && rideTrip}

              {/* Pacote 62 (Bug 2): procurando, cancelar fica só no chip do topo */}
              {(ride.status === "accepted" || ride.status === "arriving") && (
                <Button title="Cancelar corrida" variant="ghost" size="md" onPress={cancelRide} />
              )}
              {ride.status === "in_progress" && (
                <T v="caption" style={{ textAlign: "center", color: "rgba(255,255,255,0.8)" }}>
                  Em viagem não dá para cancelar pelo app. Precisa de ajuda? Use o SOS ou toque em Ajuda.
                </T>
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
              <Row gap={8} style={{ justifyContent: "space-between" }}>
                <Pressable onPress={changeDestination} accessibilityRole="button" accessibilityLabel="Voltar e trocar o destino" hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 }}>
                  <Icon name="chevron-back" size={20} color="#FFFFFF" />
                  <T v="strong" style={{ fontSize: 14, color: "#FFFFFF" }}>Trocar destino</T>
                </Pressable>
                <Pressable onPress={() => { if (origin) setTripDraft({ origin, stops, destination }); router.push("/destino"); }} accessibilityRole="button" accessibilityLabel="Editar embarque e destino" hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 }}>
                  <Icon name="create-outline" size={18} color="#FFFFFF" />
                  <T v="strong" style={{ fontSize: 14, color: "#FFFFFF" }}>Editar viagem</T>
                </Pressable>
              </Row>
              {/* Pacote 58: embarque confirmado, com atalho para ajustar no mapa */}
              {origin && (
                <Pressable
                  onPress={() => setPickupEdit(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Alterar local de embarque"
                  style={({ pressed }) => [styles.pickupRow, pressed && { opacity: 0.85 }]}
                >
                  <View style={styles.originDot} />
                  <T numberOfLines={1} style={{ flex: 1, fontSize: 14, color: "#FFFFFF" }}>
                    Embarque: {shortAddress(origin.address)}
                  </T>
                  <T v="strong" style={{ fontSize: 13, color: "#00C490" }}>Alterar</T>
                </Pressable>
              )}
              <T v="caption" style={{ textAlign: "center", fontSize: 13, marginTop: -4, color: "rgba(255,255,255,0.75)" }}>
                Escolha a categoria
              </T>
              {/* Pacote 53: duração da viagem + horário de chegada */}
              {estimateArrival && (
                <Row gap={6} style={{ justifyContent: "center" }}>
                  <Icon name="time-outline" size={16} color="#00C490" />
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14, color: "#FFFFFF" }}>
                    {estimateArrival}
                  </T>
                </Row>
              )}
              {fareRows.length ? (
                <CategoryGroups fares={fareRows} selected={category} onSelect={setCategory} part="top" onBlue />
              ) : !origin ? (
                <T style={{ fontSize: 14, color: "rgba(255,255,255,0.85)", textAlign: "center", paddingVertical: 6 }}>
                  Aguardando sua localização para calcular o preço… Confira se o GPS está ligado.
                </T>
              ) : faresError && faresError.key === routeKey ? (
                <View style={{ gap: 8, alignItems: "center", paddingVertical: 6 }}>
                  <T style={{ fontSize: 14, color: "#FFD28A", textAlign: "center" }}>
                    Não foi possível calcular o preço agora.
                  </T>
                  <T style={{ fontSize: 12, color: "rgba(255,255,255,0.75)", textAlign: "center" }}>
                    {faresError.msg}
                  </T>
                  <Pressable
                    onPress={() => {
                      setFaresError(null);
                      setFareRetry((n) => n + 1);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Tentar calcular o preço de novo"
                    style={({ pressed }) => [styles.pickupRow, { justifyContent: "center", paddingHorizontal: 18 }, pressed && { opacity: 0.85 }]}
                  >
                    <Icon name="refresh" size={18} color="#FFFFFF" />
                    <T v="strong" style={{ fontSize: 14, color: "#FFFFFF" }}>Tentar de novo</T>
                  </Pressable>
                </View>
              ) : (
                <ActivityIndicator color="#00C490" />
              )}
              {Number(chosen?.surge_cents ?? 0) > 0 && (
                <Row gap={8} style={[styles.surgeNote, { backgroundColor: "rgba(245,165,36,0.18)", borderWidth: 1, borderColor: "rgba(245,165,36,0.4)" }]}>
                  <Icon name="flash" size={16} color="#FFD28A" />
                  <T style={{ flex: 1, fontSize: 13, color: "#FFD28A" }}>
                    {dynamicReasonText(chosen!.dynamic_reasons)} · +{money(Number(chosen!.surge_cents))} no preço
                    {Number(chosen!.dynamic_multiplier ?? 0) > 1
                      ? ` (${Number(chosen!.dynamic_multiplier).toFixed(2).replace(".", ",")}x)`
                      : ""}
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
                <Pressable onPress={openPlanner} accessibilityRole="button" accessibilityLabel="Trocar local de embarque" style={{ flex: 1, minHeight: 36, justifyContent: "center" }}>
                  <T v="caption" numberOfLines={1} style={{ color: colors.darkMuted }}>
                    Embarque:{" "}
                    {origin ? shortAddress(origin.address) : "obtendo sua localização…"}
                  </T>
                </Pressable>
              </Row>
              {/* Pacote 62: GPS não respondeu e usamos a última posição conhecida */}
              {posAgeMin > 0 && (
                <T v="caption" style={{ fontSize: 12, color: colors.warning }}>
                  Sua localização é de {posAgeMin} min atrás. Confira o embarque antes de pedir.
                </T>
              )}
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
                      {(myPos ?? origin) ? `${kmLabel(kmBetween((myPos ?? origin)!, r))} · ` : ""}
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

      {/* Pacote 58: "Confirme o local de embarque" depois do destino */}
      {pickupStep && origin && (
        <PickupConfirm
          key={`pickup-${tripKey}-${pickupNonce}-${pickupEdit ? 1 : 0}`}
          start={origin}
          myPos={myPos}
          look={prefs.mapType}
          onConfirm={confirmPickup}
          onBack={pickupBack}
          onSearch={pickupSearch}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  centerBtn: { position: "absolute", right: 16, width: 50, height: 50, borderRadius: 25, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", elevation: 5, shadowColor: "#06103A", shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  pickupRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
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

/** Pacote 62 (Bug 2): barra fina e calma enquanto procura motorista. */
function SearchProgress() {
  const [x] = useState(() => new Animated.Value(0));
  const [w, setW] = useState(0);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [x]);
  const seg = Math.max(60, w * 0.3);
  return (
    <View
      onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}
      style={{ height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.16)" }}
      accessibilityRole="progressbar"
      accessibilityLabel="Procurando motorista"
    >
      {w > 0 && (
        <Animated.View
          style={{
            width: seg,
            height: 3,
            borderRadius: 2,
            backgroundColor: "#17D386",
            transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-seg, w] }) }],
          }}
        />
      )}
    </View>
  );
}
