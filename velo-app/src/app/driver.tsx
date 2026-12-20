import { GIROBACK_VISIVEL } from '@/lib/features';
import { scheduleMaintenanceReminders } from '@/lib/maintenance';
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { router, useFocusEffect } from "expo-router";
import Storage from "expo-sqlite/kv-store";
import { PhotoAvatar } from "@/components/profile-header";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { NavBanner } from "@/components/nav-banner";
import { OfferCard } from "@/components/offer-card";
import { PanicButton } from "@/components/panic-button";
import { RateRide } from "@/components/rate-ride";
import { GuaranteeCard } from "@/components/benefit-guarantee";
import { RideMap } from "@/components/ride-map";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Icon,
  IconButton,
  Input,
  Loading,
  Logo,
  Plate,
  RideSteps,
  Route,
  Row,
  Screen,
  Segmented,
  T,
  colors,
  fonts,
  radius,
} from "@/components/ui";
import { useActiveRide } from "@/hooks/use-active-ride";
import { useNavigation } from "@/hooks/use-navigation";
import { useAuth } from "@/lib/auth";
import {
  setRideActive,
  setRideDestination,
  startBackgroundLocation,
  stopBackgroundLocation,
} from "@/lib/background-location";
import { driverStatusLabel, money, spokenMoney, paymentIn, shortAddress } from "@/lib/format";
import { getCurrentPosition, getQuickPosition, openNavigation, withTimeout } from "@/lib/geo";
import { CancelSheet, DRIVER_REASONS } from "@/components/cancel-sheet";
import { CallRadar } from "@/components/call-radar";
import { ReportSheet } from "@/components/report-sheet";
import { RideAudioRecorder } from "@/components/ride-audio-recorder";
import { ErrorBoundary } from "@/components/error-boundary";
import { RideCodeModal } from "@/components/ride-code-modal";
import { startRideWithCode } from "@/lib/ride-code";
import { checkRideSafety, setSafetyRide, type SafetyAlert } from "@/lib/safety-alerts";
import { DraggableSheet } from "@/components/draggable-sheet";
import { MotoChecklist } from "@/components/moto-checklist";
import { glassCircle, glassCircleDark } from "@/components/liquid-glass";
import { SlideToOnline } from "@/components/slide-online";
import { EarningsCarousel } from "@/components/earnings-carousel";
import { RadarIcon } from "@/components/radar";
import { DOCS, docStatusInfo, docsNeedingAction, type DocType, type DriverSummary } from "@/lib/driver-summary";
import { selfieCode, takeDailySelfie } from "@/lib/daily-selfie";
import { reportMeta, type ReportKind, type RoadReport } from "@/lib/road-reports";
import { bestHotspot } from "@/lib/hotspot";
import { speak, updateSettings, useSettings } from "@/lib/settings";
import { distanceText } from "@/lib/route";
import { errorMessage, settle, supabase } from "@/lib/supabase";
import type { Driver, HeatCell, OpenRide, Ride, SurgeZone, Vehicle } from "@/lib/types";

const nextAction: Record<
  string,
  { title: string; icon: "navigate" | "person-add" | "flag" }
> = {
  accepted: { title: "Estou a caminho", icon: "navigate" },
  arriving: { title: "Passageiro embarcou", icon: "person-add" },
  in_progress: { title: "Finalizar corrida", icon: "flag" },
};

/**
 * Taxímetro Giro-Back: OCULTO no piloto (Pacote 37, pedido do Riccardo).
 * Aparece como "em construção" em Velo Benefícios; para liberar depois do
 * piloto, troque para true.
 */
const TAXIMETRO_LIBERADO = GIROBACK_VISIVEL;

/**
 * Pacote 49 — cartões informativos (MEI e selfie) com "x" para fechar.
 * Guardado só na memória: some até o app ser fechado; ao abrir a VELO de novo,
 * o cartão volta. A selfie usa o status na chave: se o status mudar
 * (ex.: em análise → aprovada), o cartão novo aparece.
 */
const dismissedCards = new Set<string>();

/** Pacote 62 (B12): intenção de ficar online após a selfie do dia */
const WANT_ONLINE_KEY = "velo.wantOnlineAfterSelfie.v1";
/** Pacote 62 (B19): o servidor aceita "não pagou" só até 3 h após a corrida. */
function unpaidOpen(r: { completed_at?: string | null }) {
  if (!r.completed_at) return true;
  return Date.now() - new Date(r.completed_at).getTime() < 3 * 3600 * 1000;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function CardClose({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ position: "absolute", top: 6, right: 6, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,31,68,0.08)", zIndex: 2 }}>
      <Icon name="close" size={16} color={colors.muted} />
    </Pressable>
  );
}

export default function DriverHome() {
  // Velo 37: tipo de cadastro (PF/MEI) escolhido no cadastro é gravado no
  // primeiro acesso, caso o cadastro tenha exigido confirmar o e-mail antes.
  const { session: bizSession } = useAuth();
  useEffect(() => {
    const meta = bizSession?.user.user_metadata as { person_type?: string; cnpj?: string; business_name?: string } | undefined;
    const uidBiz = bizSession?.user.id;
    // Correção A9: vale para PF e MEI (antes só MEI era reaplicado e PF que
    // falhou no cadastro ficava chosen=false para sempre).
    if (!uidBiz || (meta?.person_type !== 'mei' && meta?.person_type !== 'pf')) return;
    if (meta.person_type === 'mei' && !meta.cnpj) return;
    supabase.rpc('my_driver_business').then(async ({ data, error }) => {
      if (error) return;
      const cur = data as { person_type?: string; chosen?: boolean } | null;
      // Correção A9: quem já escolheu (chosen=true) nunca é revertido pelo
      // metadado do cadastro — trocar de celular não desfaz troca feita no
      // Perfil. A flag por aparelho saiu: quem manda é o banco.
      if (cur?.chosen) return;
      const { error: e2 } = await supabase.rpc('set_driver_business', {
        p_type: meta.person_type,
        p_cnpj: meta.person_type === 'mei' ? meta.cnpj : null,
        p_name: meta.person_type === 'mei' ? (meta.business_name ?? '') : null,
      });
      if (e2) {
        // não engole: avisa e tenta de novo no próximo acesso (chosen segue false)
        Alert.alert(
          'Cadastro PF/MEI',
          'Não foi possível gravar sua escolha de Pessoa Física/MEI agora. Ela será tentada de novo ao abrir o app; se continuar, confira no Perfil.',
        );
      }
    });
  }, [bizSession?.user.id, bizSession?.user.user_metadata]);
  // Velo 37: lembretes diários de manutenção (óleo, pneus, revisão) — reagenda ao abrir
  useEffect(() => {
    if (bizSession?.user.id) scheduleMaintenanceReminders(bizSession.user.id);
  }, [bizSession?.user.id]);
  const { session, signOut } = useAuth();
  const uid = session?.user.id;
  const [driver, setDriver] = useState<Driver | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Correção A7: erro ao carregar não vira loading infinito
  const [loadError, setLoadError] = useState<string | null>(null);
  const [earnings, setEarnings] = useState({ count: 0, net: 0, giroback: 0, weekNet: 0, weekCount: 0, weekGiro: 0 });

  const loadDriver = useCallback(async () => {
    if (!uid) return;
    const [{ data: d, error: eDriver }, { data: v, error: eVehicle }] = await Promise.all([
      supabase
        .from("drivers")
        .select("id, status, cnh_has_ear, is_online, lat, lng, rating_avg, rating_count")
        .eq("id", uid)
        .single(),
      supabase
        .from("vehicles")
        .select("plate, model, color, year")
        .eq("driver_id", uid)
        .maybeSingle(),
    ]);
    if (eDriver || !d) {
      setLoadError(
        'Não foi possível carregar seu cadastro de motorista. Confira a internet e tente de novo.',
      );
      setLoaded(true);
      return;
    }
    setLoadError(eVehicle ? 'Não foi possível carregar o veículo. Tente de novo.' : null);
    setDriver(d as Driver);
    setVehicle((v as Vehicle) ?? null);
    setLoaded(true);
  }, [uid]);

  const loadEarnings = useCallback(async () => {
    if (!uid) return;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    // semana começa na segunda-feira (igual ao acerto semanal)
    const monday = new Date(start);
    monday.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const { data } = await supabase
      .from("rides")
      .select("fare_cents, commission_cents, giroback_cents, completed_at")
      .eq("driver_id", uid)
      .eq("status", "completed")
      .gte("completed_at", monday.toISOString());
    const week = (data ?? []) as {
      fare_cents: number;
      commission_cents: number;
      giroback_cents: number;
      completed_at: string;
    }[];
    const today = week.filter((r) => new Date(r.completed_at) >= start);
    const net = (l: typeof week) => l.reduce((s, r) => s + r.fare_cents - r.commission_cents, 0);
    const giro = (l: typeof week) => l.reduce((s, r) => s + (r.giroback_cents ?? 0), 0);
    setEarnings({
      count: today.length,
      net: net(today),
      giroback: giro(today),
      weekNet: net(week),
      weekCount: week.length,
      weekGiro: giro(week),
    });
  }, [uid]);

  useEffect(() => {
    // dispara depois do render (evita setState síncrono dentro do efeito)
    const t = setTimeout(() => {
      loadDriver();
      loadEarnings();
    }, 0);
    return () => clearTimeout(t);
  }, [loadDriver, loadEarnings]);

  async function logout() {
    if (driver?.is_online) {
      await stopBackgroundLocation();
      await supabase.rpc("set_driver_online", { p_online: false });
    }
    signOut();
  }

  if (!loaded) return <Loading />;
  if (!driver)
    return (
      <Screen>
        <View style={{ flex: 1, justifyContent: "center", gap: 16, padding: 24 }}>
          <T v="title" style={{ textAlign: "center" }}>Algo deu errado</T>
          <T v="caption" style={{ textAlign: "center" }}>
            {loadError ?? 'Não foi possível carregar seu cadastro de motorista.'}
          </T>
          <Button
            title="Tentar de novo"
            onPress={() => {
              setLoaded(false);
              setLoadError(null);
              loadDriver();
            }}
          />
          <Button title="Sair da conta" variant="ghost" onPress={logout} />
        </View>
      </Screen>
    );

  if (!vehicle)
    return <DriverOnboarding onDone={loadDriver} onLogout={logout} />;

  if (driver.status !== "approved")
    return (
      <DriverPending
        blocked={driver.status === "blocked"}
        vehicle={vehicle}
        onCheck={loadDriver}
        onLogout={logout}
      />
    );

  return (
    <DriverWork
      driver={driver}
      onDriverChange={setDriver}
      earnings={earnings}
      onRideDone={loadEarnings}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Cadastro em análise: envia os documentos e aguarda a equipe VELO     */
/* ------------------------------------------------------------------ */

const REQUIRED_DOCS: DocType[] = ["cnh", "crlv", "selfie"];

function DriverPending({
  blocked,
  vehicle,
  onCheck,
  onLogout,
}: {
  blocked: boolean;
  vehicle: Vehicle;
  onCheck: () => void;
  onLogout: () => void;
}) {
  const [summary, setSummary] = useState<DriverSummary | null>(null);
  const [noDocsTable, setNoDocsTable] = useState(false);
  // Pacote 62 (B11): chave Pix já no cadastro, antes de ficar online
  const [hasPix, setHasPix] = useState<boolean | null>(null);
  // Pacote 62 (B2b): pendente/bloqueado corrige CNH e veículo e reenvia
  const [fixing, setFixing] = useState(false);

  const loadDocs = useCallback(async () => {
    try {
      const [sum, pix] = await Promise.all([supabase.rpc("my_driver_summary"), supabase.rpc("my_pix_key")]);
      if (!pix.error) setHasPix(Boolean((pix.data as { key?: string | null } | null)?.key));
      if (sum.error) return setNoDocsTable(true);
      setSummary(sum.data as DriverSummary);
    } catch {
      // sem internet: mantém o que já está na tela; "Verificar aprovação" tenta de novo
    }
  }, []);

  // recarrega ao voltar da tela de documentos / Pix / Perfil
  useFocusEffect(
    useCallback(() => {
      loadDocs();
    }, [loadDocs]),
  );

  // Pacote 62 (B9): a aprovação aparece sozinha — confere a cada 60 s
  // (espaçado, sem polling curto) e ao voltar para o app. O botão
  // "Verificar aprovação" continua como reserva.
  useEffect(() => {
    const check = () => {
      void loadDocs();
      onCheck();
    };
    const t = setInterval(check, 60000);
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") check();
    });
    return () => {
      clearInterval(t);
      app.remove();
    };
  }, [loadDocs, onCheck]);

  const docs = REQUIRED_DOCS.map((t) => {
    const meta = DOCS.find((d) => d.type === t)!;
    const st = summary?.documents?.[t]?.status ?? "missing";
    return { ...meta, st };
  });
  const missing = docs.filter((d) => d.st === "missing" || d.st === "rejected" || d.st === "expired");
  const waiting = !noDocsTable && summary != null && missing.length === 0;

  const title = blocked
    ? "Cadastro bloqueado"
    : noDocsTable || waiting
      ? "Cadastro em análise"
      : "Envie seus documentos";
  const text = blocked
    ? "Fale com a equipe VELO pelo botão abaixo para entender o motivo. Se algum dado estiver errado, corrija e reenvie."
    : noDocsTable
      ? "Recebemos seus dados. Assim que a equipe VELO aprovar, você já pode ficar online e receber corridas."
      : waiting
        ? "Documentos recebidos. A equipe VELO confere em até 1 dia útil. Quando aprovar, o app libera as corridas."
        : `Falta${missing.length > 1 ? "m" : ""} ${missing.length} documento${missing.length > 1 ? "s" : ""}. Sem ${missing.length > 1 ? "eles" : "ele"} a equipe VELO não consegue aprovar seu cadastro.`;

  if (fixing)
    return (
      <DriverOnboarding
        mode="fix"
        initial={vehicle}
        onDone={() => {
          setFixing(false);
          void loadDocs();
          onCheck();
        }}
        onCancel={() => setFixing(false)}
        onLogout={onLogout}
      />
    );

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 24, gap: 20, flexGrow: 1 }}>
        <Row style={{ justifyContent: "space-between" }}>
          <Logo height={32} />
          <IconButton icon="log-out-outline" label="Sair" onPress={onLogout} />
        </Row>
        <View style={{ gap: 18 }}>
          {!blocked && !noDocsTable && <T v="overline">ETAPA 3 DE 3</T>}
          <View style={[styles.statusIcon, blocked && { backgroundColor: "rgba(242,85,85,0.15)" }]}>
            <Icon
              name={blocked ? "close-circle-outline" : waiting || noDocsTable ? "hourglass-outline" : "document-attach-outline"}
              size={40}
              color={blocked ? colors.danger : colors.cta}
            />
          </View>
          <T v="title">{title}</T>
          <T v="caption" style={{ fontSize: 15 }}>
            {text}
          </T>

          {!blocked && !noDocsTable && (
            <Card style={{ gap: 12 }}>
              {docs.map((d) => {
                const info = docStatusInfo[d.st as keyof typeof docStatusInfo];
                return (
                  <Row key={d.type} gap={12}>
                    <Icon name={d.icon} size={22} color={colors.text} />
                    <T v="strong" style={{ flex: 1 }}>
                      {d.title}
                    </T>
                    <Badge label={info.label} tone={info.tone} />
                  </Row>
                );
              })}
            </Card>
          )}

          <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Icon name="car-sport-outline" size={24} color={colors.brand} />
            <View style={{ flex: 1 }}>
              <T v="strong">
                {vehicle.model} {vehicle.color}
              </T>
              <T v="caption">{vehicle.year}</T>
            </View>
            <Plate plate={vehicle.plate} />
          </Card>

          {/* Pacote 62 (B4): texto igual ao comportamento atual — a selfie dos
              documentos é para conferir a identidade; a foto que o passageiro
              vê é a foto de perfil aprovada */}
          {!blocked && (
            <T v="caption" style={{ fontSize: 13 }}>
              A selfie dos documentos serve para conferir sua identidade. Depois da
              aprovação, envie sua foto de perfil em Perfil: é ela que o passageiro vê,
              depois que a equipe VELO aprovar.
            </T>
          )}

          {/* Pacote 62 (B11): chave Pix pedida já no cadastro */}
          <Pressable
            onPress={() => router.push("/pix")}
            accessibilityRole="button"
            accessibilityLabel="Chave Pix para receber"
            style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}>
            <Card style={{ flexDirection: "row", alignItems: "center", gap: 12, borderColor: hasPix === false ? colors.warning : colors.border }}>
              <Icon name="qr-code-outline" size={24} color={hasPix ? colors.brand : colors.warning} />
              <View style={{ flex: 1 }}>
                <T v="strong">{hasPix ? "Chave Pix cadastrada" : "Cadastre sua chave Pix"}</T>
                <T v="caption">
                  {hasPix ? "É nela que o passageiro paga as corridas Pix." : "Sem chave Pix você não recebe corridas pagas em Pix."}
                </T>
              </View>
              <Icon name="chevron-forward" size={18} color={colors.muted} />
            </Card>
          </Pressable>

          {/* Pacote 62 (B2b): corrigir dados e falar com a VELO, também para bloqueado */}
          <Card style={{ gap: 4 }}>
            <T v="strong" style={{ marginBottom: 4 }}>Algum dado errado?</T>
            <Button title="Corrigir CNH e veículo" icon="create-outline" variant="secondary" size="md" onPress={() => setFixing(true)} />
            <Button title="Pessoa Física ou MEI" icon="briefcase-outline" variant="ghost" size="md" onPress={() => router.push("/perfil")} />
            <Button title="Fale com a VELO" icon="chatbubbles-outline" variant="ghost" size="md" onPress={() => router.push("/suporte")} />
          </Card>
        </View>
        <View style={{ flex: 1 }} />
        {!blocked && !noDocsTable && (
          <Button
            title={missing.length ? "Enviar documentos" : "Ver meus documentos"}
            icon="camera-outline"
            variant={missing.length ? "primary" : "secondary"}
            onPress={() => router.push("/documentos")}
          />
        )}
        <Button
          title="Verificar aprovação"
          icon="refresh"
          variant="secondary"
          onPress={() => {
            loadDocs();
            onCheck();
          }}
        />
      </ScrollView>
    </Screen>
  );
}

/* ------------------------------------------------------------------ */

function DriverWork({
  driver,
  onDriverChange,
  earnings,
  onRideDone,
}: {
  driver: Driver;
  onDriverChange: (d: Driver) => void;
  earnings: { count: number; net: number; giroback: number; weekNet: number; weekCount: number; weekGiro: number };
  onRideDone: () => void;
}) {
  const settings = useSettings();
  const { ride, finishedRide, clearFinished, refresh } = useActiveRide(
    driver.id,
    "driver",
  );
  const [position, setPosition] = useState<{
    lat: number;
    lng: number;
    heading?: number | null;
    // P0 (Velo 34): velocidade em m/s, para o alerta de velocidade
    speed?: number | null;
  } | null>(
    driver.lat != null && driver.lng != null
      ? { lat: driver.lat, lng: driver.lng }
      : null,
  );
  const [openRides, setOpenRides] = useState<OpenRide[]>([]);
  // Pacote 62 (B22): falha da lista de ofertas aparece com "Tentar de novo"
  const [listError, setListError] = useState(false);
  const reloadOpenRef = useRef<() => void>(() => {});
  const voice = settings.voice;
  const [docAlert, setDocAlert] = useState(false);
  // por corrida: 'velo' = GPS do app; 'waze'/'google' = app externo
  const [rideNav, setRideNav] = useState<{ id: string; mode: "velo" | "waze" | "google" } | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // P0 segurança (Pacote 32): código de verificação + alertas de velocidade/zonas
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  // Correção A3: pausa por tentativas do PIN trava o botão por 1 minuto
  const [codePausedUntil, setCodePausedUntil] = useState<number | null>(null);
  const [safetyAlert, setSafetyAlert] = useState<SafetyAlert | null>(null);
  const [paidAsked, setPaidAsked] = useState<string | null>(null);
  // Pacote 62 (B19): corrida que ainda espera o "Recebeu?" depois da avaliação
  const [payCheckRide, setPayCheckRide] = useState<Ride | null>(null);
  useEffect(() => {
    supabase.rpc("my_driver_summary").then(({ data, error }) => {
      if (error || !data) return;
      setDocAlert(docsNeedingAction(data as DriverSummary) > 0);
    });
  }, []);
  const [heat, setHeat] = useState<HeatCell[]>([]);
  const [surge, setSurge] = useState<SurgeZone[]>([]);
  const [follow, setFollow] = useState(true);
  // Pacote 57: botão centralizar (mira) em todos os estados
  const [centerSignal, setCenterSignal] = useState(0);
  const lastSent = useRef(0);
  // Pacote 62 (B17): envio da posição falhando (sem internet) vira aviso
  const [sendFailing, setSendFailing] = useState(false);
  // corridas que o motorista deixou passar: voltam 1 vez após 45 s e depois ficam no radar
  const [ignored, setIgnored] = useState<Record<string, { at: number; times: number }>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const watcher = useRef<Location.LocationSubscription | null>(null);
  // 'background': posição enviada mesmo com a tela apagada; 'screen-only': só com o app aberto (Expo Go ou sem permissão)
  const [bgMode, setBgMode] = useState<
    "checking" | "background" | "screen-only"
  >("checking");
  const bgRef = useRef(false);

  // online: liga a localização em segundo plano (e religa se o app foi reaberto)
  useEffect(() => {
    if (!driver.is_online) return;
    let active = true;
    startBackgroundLocation().then((r) => {
      if (!active) return;
      bgRef.current = r.ok;
      setBgMode(r.ok ? "background" : "screen-only");
      if (!r.ok && r.reason === "background-denied") {
        Alert.alert(
          "Permita a localização o tempo todo",
          "Para receber corridas com a tela apagada, abra Configurações › Apps › Velo › Localização e escolha “Permitir o tempo todo”.",
        );
      }
    });
    return () => {
      active = false;
    };
  }, [driver.is_online]);

  // posição no mapa enquanto a tela está aberta (envia ao banco só se o segundo plano não estiver ativo).
  // Durante a corrida atualiza a cada ~2 s / 8 m, para a navegação curva a curva.
  const inRide = Boolean(ride);
  useEffect(() => {
    if (!driver.is_online) return;
    let active = true;
    (async () => {
      try {
        const sub = await Location.watchPositionAsync(
          inRide
            ? {
                accuracy: Location.Accuracy.BestForNavigation,
                timeInterval: 2000,
                distanceInterval: 8,
              }
            : {
                accuracy: Location.Accuracy.High,
                timeInterval: 10000,
                distanceInterval: 30,
              },
          (pos) => {
            const p = {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              heading: pos.coords.heading,
              // P0 (Velo 34): velocidade em m/s, para o alerta de velocidade
              speed: pos.coords.speed ?? null,
            };
            setPosition(p);
            // envio ao banco: 10 s na corrida (mapa do passageiro e taxímetro), 20 s sem corrida
            if (!bgRef.current && Date.now() - lastSent.current > (inRide ? 10000 : 20000)) {
              lastSent.current = Date.now();
              // Pacote 62 (Bug 3): no supabase-js a chamada só sai quando a
              // promessa é consumida; sem o .then a posição nunca era enviada
              // com o segundo plano desligado (carro parado para o passageiro,
              // motorista sumindo das chamadas). Falhou: sem alerta; libera o
              // próximo ciclo do GPS para tentar de novo (mesmo ritmo).
              supabase
                .rpc("update_driver_location", { p_lat: p.lat, p_lng: p.lng })
                .then(
                  ({ error }) => {
                    if (error) lastSent.current = 0;
                    setSendFailing(Boolean(error));
                  },
                  () => {
                    lastSent.current = 0;
                    setSendFailing(true);
                  },
                );
            }
          },
        );
        if (active) watcher.current = sub;
        else sub.remove();
      } catch (e) {
        Alert.alert("Localização", errorMessage(e));
      }
    })();
    return () => {
      active = false;
      watcher.current?.remove();
      watcher.current = null;
    };
  }, [driver.is_online, inRide]);

  // dinâmica automática: zonas com +R$ e pessoas procurando (atualiza a cada 6 min;
  // o servidor mantém o mesmo mapa por 6 min). Sem o Velo 14, usa o mapa de calor antigo.
  useEffect(() => {
    if (ride) return;
    const load = async () => {
      const { data, error } = await supabase.rpc("surge_map");
      if (!error) {
        setSurge((data as SurgeZone[]) ?? []);
        setHeat([]);
        return;
      }
      const h = await supabase.rpc("demand_heat");
      if (!h.error) setHeat((h.data as HeatCell[]) ?? []);
    };
    load();
    const t = setInterval(load, 360000); // o servidor recalcula a cada 6 min
    return () => clearInterval(t);
  }, [ride]);

  // altura visível da barra de baixo (para o mapa e o botão Ficar online não ficarem embaixo dela)
  const [sheetVisible, setSheetVisible] = useState(180);
  const positionRef = useRef(position);
  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  // avisos no mapa (Velo 21): carrega ao ficar online e a cada 3 min
  const [reports, setReports] = useState<RoadReport[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportBusy, setReportBusy] = useState<ReportKind | null>(null);
  const loadReports = useCallback(async () => {
    const p = positionRef.current;
    if (!p) return;
    const { data, error } = await supabase.rpc("road_reports_near", { p_lat: p.lat, p_lng: p.lng, p_km: 15 });
    if (!error) setReports((data as RoadReport[]) ?? []);
  }, []);
  useEffect(() => {
    if (!driver.is_online) return;
    const first = setTimeout(loadReports, 1500);
    const t = setInterval(loadReports, 180000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [driver.is_online, loadReports]);

  async function sendReport(kind: ReportKind) {
    setReportBusy(kind);
    try {
      const p = positionRef.current ?? (await getCurrentPosition());
      const { data, error } = await supabase.rpc("report_road", { p_kind: kind, p_lat: p.lat, p_lng: p.lng, p_note: null });
      if (error) throw error;
      setReportOpen(false);
      const merged = (data as { merged?: boolean } | null)?.merged;
      Alert.alert(
        "Obrigado!",
        kind === "mapa"
          ? "A equipe VELO vai conferir o problema no mapa."
          : merged
            ? "Outro motorista já tinha avisado. Sua confirmação deixa o aviso mais tempo no mapa."
            : "Seu aviso já aparece no mapa dos motoristas da região.",
      );
      loadReports();
    } catch (e) {
      Alert.alert("Não foi possível avisar", errorMessage(e));
    } finally {
      setReportBusy(null);
    }
  }

  function askStillThere(r: RoadReport) {
    const m = reportMeta(r.kind);
    if (r.mine) return Alert.alert(m.label, "Este aviso é seu. Obrigado por ajudar os outros motoristas.");
    Alert.alert(m.label, "Ainda está aí?", [
      { text: "Agora não", style: "cancel" },
      { text: "Não está mais", onPress: () => supabase.rpc("vote_road_report", { p_id: r.id, p_still_there: false }).then(loadReports) },
      { text: "Sim, está", onPress: () => supabase.rpc("vote_road_report", { p_id: r.id, p_still_there: true }).then(loadReports) },
    ]);
  }

  // chave Pix do motorista (Velo 19): avisa se pegou corrida em Pix sem chave
  const [myPix, setMyPix] = useState<boolean | null>(null);
  const pixRide = ride?.payment_method === "pix" ? ride.id : null;
  useEffect(() => {
    if (!pixRide) return;
    supabase.rpc("my_pix_key").then(({ data, error }) => {
      if (error) return; // servidor sem o Velo 19
      setMyPix(Boolean((data as { key: string | null } | null)?.key));
    });
  }, [pixRide]);

    // corridas abertas: o push "Nova corrida" (já enviado só aos motoristas próximos)
  // faz o app buscar a lista na hora; consulta de reserva a cada 60 s.
  // Antes eram consultas a cada 5 s, o maior gasto de tráfego do plano gratuito.
  useEffect(() => {
    if (!driver.is_online || ride) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      // v3 (Velo 14) traz dinâmica; reservas para o servidor antigo
      // Pacote 62 (B22): settle() nunca lança; se todas falharem, a lista
      // velha sai da tela (não dá para aceitar oferta vencida) e aparece o
      // erro com "Tentar de novo" — antes ficava "Procurando corridas" mudo.
      let { data, error } = await settle(supabase.rpc("list_open_rides_v6"));
      if (error) ({ data, error } = await settle(supabase.rpc("list_open_rides_v5")));
      if (error) ({ data, error } = await settle(supabase.rpc("list_open_rides_v4")));
      if (error) ({ data, error } = await settle(supabase.rpc("list_open_rides_v3")));
      if (error) ({ data, error } = await settle(supabase.rpc("list_open_rides_v2")));
      if (error) ({ data, error } = await settle(supabase.rpc("list_open_rides")));
      if (error) {
        setOpenRides([]);
        setListError(true);
        return;
      }
      setListError(false);
      setOpenRides((data as OpenRide[]) ?? []);
    };
    reloadOpenRef.current = () => void load();
    const soon = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        load();
      }, 500);
    };
    load();
    const push = Notifications.addNotificationReceivedListener((n) => {
      const type = (n.request.content.data as { type?: string } | undefined)?.type;
      if (type === "new_ride") soon();
    });
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") soon();
    });
    const t = setInterval(load, 60000);
    return () => {
      if (pending) clearTimeout(pending);
      clearInterval(t);
      push.remove();
      app.remove();
    };
  }, [driver.is_online, ride]);

  useEffect(() => {
    if (finishedRide) onRideDone();
  }, [finishedRide, onRideDone]);

  // Pacote 42: checklist da moto antes de ficar online (Velo 40)
  const [motoOpen, setMotoOpen] = useState(false);
  const [motoBusy, setMotoBusy] = useState(false);

  async function confirmMotoChecklist() {
    setMotoBusy(true);
    const { error } = await supabase.rpc("submit_moto_checklist", { p_helmet: true, p_pants: true, p_shoes: true });
    setMotoBusy(false);
    if (error) return Alert.alert("Checklist da moto", errorMessage(error));
    setMotoOpen(false);
    toggleOnline(true);
  }

  // Pacote 43: "Ficar online" com resposta imediata, etapas visíveis e tempo máximo.
  // Antes: GPS de alta precisão sem limite (até 60 s ou para sempre em lugar fechado),
  // consulta do checklist antes do carregamento aparecer e banco sem tempo máximo.
  const [onlineStep, setOnlineStep] = useState<string | null>(null);
  const onlineBusy = useRef(false);

  async function toggleOnline(value: boolean, afterSelfie = false) {
    if (onlineBusy.current) return; // toque duplo
    onlineBusy.current = true;
    setBusy("online");
    setOnlineStep(value ? "Verificando…" : "Saindo…");
    try {
      if (value && !afterSelfie) {
        // checklist da moto: no máximo 4 s; se a internet demorar, o banco confere de qualquer jeito
        const m = await withTimeout(supabase.rpc("my_moto_check"), 4000)
          .then((r) => r.data as { required?: boolean; done?: boolean } | null)
          .catch(() => null);
        if (m?.required && !m.done) {
          setMotoOpen(true);
          return;
        }
      }
      if (value) setOnlineStep("Localizando…");
      const p = value ? await getQuickPosition(6000) : null;
      if (value) setOnlineStep("Conectando…");
      const { data, error } = await withTimeout(
        supabase.rpc("set_driver_online", {
          p_online: value,
          p_lat: p?.lat ?? null,
          p_lng: p?.lng ?? null,
        }),
        12000,
      );
      if (error) throw error;
      if (p) setPosition(p);
      if (!value) {
        await stopBackgroundLocation();
        bgRef.current = false;
      }
      onDriverChange(data as Driver);
    } catch (e) {
      const raw = e instanceof Error ? e.message : "";
      if (raw === "TIMEOUT") {
        // o pedido pode ter chegado mesmo assim: confere o estado real antes de avisar
        const { data: row } = await withTimeout(supabase.from("drivers").select("*").eq("id", driver.id).single(), 5000).catch(() => ({ data: null }));
        if (row && (row as Driver).is_online === value) {
          onDriverChange(row as Driver);
          return;
        }
        return Alert.alert("A conexão está lenta", value ? "Não conseguimos te colocar online agora." : "Não conseguimos te tirar do online agora.", [
          { text: "Cancelar", style: "cancel" },
          { text: "Tentar de novo", onPress: () => toggleOnline(value, afterSelfie) },
        ]);
      }
      if (raw === "GPS_SEM_SINAL") {
        return Alert.alert("Sem sinal de GPS", "Não achamos sua localização. Vá para um lugar aberto, confira se a localização do celular está ligada e tente de novo.", [
          { text: "Cancelar", style: "cancel" },
          { text: "Tentar de novo", onPress: () => toggleOnline(value, afterSelfie) },
        ]);
      }
      const msg = errorMessage(e);
      const code = selfieCode(msg);
      if (code === "missing" && !afterSelfie) {
        setBusy(null);
        return Alert.alert(
          "Selfie do dia",
          "Uma vez por dia, antes de ficar online, a VELO pede uma selfie para confirmar que é você dirigindo. Rosto de frente, sem óculos escuros e sem boné.",
          [
            { text: "Agora não", style: "cancel" },
            { text: "Tirar selfie", onPress: () => selfieThenOnline() },
          ],
        );
      }
      if (msg.includes("CHECKLIST_MOTO")) {
        setBusy(null);
        return setMotoOpen(true);
      }
      if (code === "review") {
        // Pacote 44: o cartão de status assume daqui e entra online ao aprovar
        markWantOnline();
        void loadSelfie();
      }
      else if (code === "rejected")
        Alert.alert(
          "Selfie não aceita",
          "Tire outra com o rosto de frente, bem iluminado, sem óculos escuros e sem boné. Na 3ª recusa do dia, o acesso fica bloqueado até amanhã.",
          [
            { text: "Agora não", style: "cancel" },
            { text: "Tirar outra selfie", onPress: () => selfieThenOnline() },
          ],
        );
      else if (code === "blocked")
        Alert.alert("Bloqueado por hoje", "Três selfies foram recusadas hoje. Por segurança, tente de novo amanhã ou fale com a VELO em Configuração › Fale com a VELO.");
      else Alert.alert("Não foi possível", msg);
    } finally {
      onlineBusy.current = false;
      setOnlineStep(null);
      setBusy(null);
    }
  }

  async function selfieThenOnline() {
    setBusy("online");
    try {
      const r = await takeDailySelfie(driver.id);
      void loadSelfie();
      if (r.mode === "approve_first" && r.status !== "approved") {
        markWantOnline();
        return;
      }
      await toggleOnline(true, true);
    } catch (e) {
      const msg = errorMessage(e);
      if (msg.includes("SELFIE_BLOQUEADA"))
        Alert.alert("Bloqueado por hoje", "Três selfies foram recusadas hoje. Por segurança, tente de novo amanhã ou fale com a VELO.");
      else if (msg !== "CANCELADA")
        // falha na captura ou no envio: deixa tentar de novo na hora
        Alert.alert("A selfie não foi enviada", msg, [
          { text: "Cancelar", style: "cancel" },
          { text: "Tentar de novo", onPress: () => selfieThenOnline() },
        ]);
    } finally {
      setBusy(null);
    }
  }

  // Pacote 44 — selfie do dia com status ao vivo: cartão na tela inicial
  // offline mostrando pendente/aprovada/recusada e tentativa X de 3,
  // atualizando sozinho (consulta leve a cada 15 s só enquanto pendente).
  // Se o motorista tentou ficar online e a selfie aprovar, entra online
  // sem precisar tocar de novo. Sem o SQL Velo 40, o cartão não aparece.
  type SelfieState = { mode: string | null; status: string | null; note: string | null; attempts: number; blocked: boolean };
  const [selfie, setSelfie] = useState<SelfieState | null>(null);
  // Pacote 62 (B12): a intenção de entrar online depois da selfie fica
  // guardada no aparelho (vale só para hoje). Antes ficava só na memória e
  // dependia de o app ter visto o status "pendente": com aprovação rápida
  // ou reabrindo o app, a promessa "você entra online automaticamente" falhava.
  const markWantOnline = useCallback(() => {
    try {
      Storage.setItemSync(WANT_ONLINE_KEY, todayKey());
    } catch {
      // sem armazenamento: o motorista entra online pelo botão
    }
  }, []);
  const toggleOnlineRef = useRef(toggleOnline);
  useEffect(() => {
    toggleOnlineRef.current = toggleOnline;
  });
  const loadSelfie = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_daily_check");
    if (error || !data) return;
    const next = data as SelfieState;
    setSelfie(next);
    let want = false;
    try {
      want = Storage.getItemSync(WANT_ONLINE_KEY) === todayKey();
    } catch {
      want = false;
    }
    if (next.status === "approved" && want) {
      try {
        Storage.removeItemSync(WANT_ONLINE_KEY);
      } catch {
        // segue
      }
      Alert.alert("Selfie aprovada", "Tudo certo. Você já está ficando online.");
      void toggleOnlineRef.current(true, true);
    }
  }, []);
  useEffect(() => {
    if (driver.is_online) return;
    void loadSelfie();
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") void loadSelfie();
    });
    return () => app.remove();
  }, [driver.is_online, loadSelfie]);
  useEffect(() => {
    if (driver.is_online || selfie?.status !== "pending") return;
    const t = setInterval(() => void loadSelfie(), 15000);
    return () => clearInterval(t);
  }, [driver.is_online, selfie?.status, loadSelfie]);

  // Pacote 44 — PF/MEI: quem cadastrou antes da escolha obrigatória e ainda
  // não confirmou vê um cartão para confirmar (Perfil, mesma validação).
  const [bizChosen, setBizChosen] = useState<boolean | null>(null);
  const [, setDismissTick] = useState(0);
  const dismissCard = useCallback((key: string) => {
    dismissedCards.add(key);
    setDismissTick((n) => n + 1);
  }, []);
  const selfieCardKey = selfie ? `selfie:${selfie.blocked ? "blocked" : selfie.status ?? "none"}` : "selfie";
  // Pacote 62 (B11): chave Pix cadastrada? (reconfere ao voltar da tela Pix)
  const [hasPix, setHasPix] = useState<boolean | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      supabase.rpc("my_pix_key").then(
        ({ data, error }) => {
          if (!alive || error) return;
          setHasPix(Boolean((data as { key?: string | null } | null)?.key));
        },
        () => {},
      );
      return () => {
        alive = false;
      };
    }, []),
  );
  const warnedNoPix = useRef(false);
  useEffect(() => {
    if (!driver.is_online || hasPix !== false || warnedNoPix.current) return;
    warnedNoPix.current = true;
    Alert.alert(
      "Cadastre sua chave Pix",
      "Sem chave Pix você não recebe corridas pagas em Pix. Dinheiro e cartão continuam chegando.",
      [
        { text: "Agora não", style: "cancel" },
        { text: "Cadastrar", onPress: () => router.push("/pix") },
      ],
    );
  }, [driver.is_online, hasPix]);

  // Pacote 62 (B2a): reconfere ao voltar para a tela (ex.: depois de
  // confirmar PF/MEI no Perfil o cartão some na hora, sem reabrir o app)
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      supabase.rpc("my_driver_business").then(
        ({ data, error }) => {
          if (!alive || error) return;
          const chosen = (data as { chosen?: boolean } | null)?.chosen;
          setBizChosen(typeof chosen === "boolean" ? chosen : null);
        },
        () => {},
      );
      return () => {
        alive = false;
      };
    }, []),
  );

  // aviso de acerto em atraso (Velo 25): consulta ao ficar online e a cada 10 min
  const [debt, setDebt] = useState<{ warn: boolean; blocked: boolean; overdue_cents: number } | null>(null);
  useEffect(() => {
    if (!driver.is_online) return;
    const load = () =>
      supabase.rpc("my_debt").then(({ data, error }) => {
        if (!error) setDebt(data as { warn: boolean; blocked: boolean; overdue_cents: number });
      });
    const first = setTimeout(load, 0);
    const t = setInterval(load, 600000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [driver.is_online]);

  async function accept(id: string) {
    const offer = openRides.find((r) => r.id === id);
    setBusy(id);
    // Pacote 62 (B13): settle() nunca lança — o botão sempre para de girar
    const { error } = await settle(supabase.rpc("accept_ride", { p_ride_id: id }));
    setBusy(null);
    refresh();
    if (error) {
      const msg = errorMessage(error);
      if (msg.includes("DEBITO_LIMITE")) {
        return Alert.alert("Acerto em atraso", msg.replace("DEBITO_LIMITE: ", ""), [
          { text: "Agora não", style: "cancel" },
          { text: "Acertar agora", onPress: () => router.push("/acerto") },
        ]);
      }
      return Alert.alert("Corrida indisponível", msg);
    }
    if (!offer) return;
    const go = (mode: "velo" | "waze" | "google") => {
      setRideNav({ id, mode });
      if (mode !== "velo") openNavigation(offer.origin_lat, offer.origin_lng, mode);
    };
    if (settings.onAccept !== "ask") return go(settings.onAccept);
    Alert.alert(
      "Como você quer ir até o passageiro?",
      "Dá para deixar fixo em Menu › Configuração.",
      [
        { text: "GPS VELO", onPress: () => go("velo") },
        { text: "Waze", onPress: () => go("waze") },
        { text: "Google Maps", onPress: () => go("google") },
      ],
      { cancelable: true, onDismiss: () => go("velo") },
    );
  }

  async function advance() {
    if (!ride) return;
    // P0 segurança (Velo 32): o embarque só começa com o código da passageira
    // Velo 58: o código virou opcional (chave no painel). Sem o Velo 58
    // aplicado o campo não vem e o código continua obrigatório.
    if (ride.status === "arriving" && ride.code_required !== false) {
      setCodeError(null);
      setCodeOpen(true);
      return;
    }
    if (ride.status === "arriving") {
      setBusy("advance");
      const { error } = await settle(supabase.rpc("start_ride_no_code", { p_ride_id: ride.id }));
      setBusy(null);
      if (error) return Alert.alert("Não foi possível iniciar a viagem", errorMessage(error));
      const ext = rideNav?.id === ride.id && rideNav.mode !== "velo" ? rideNav.mode : null;
      if (ext) openNavigation(ride.dest_lat, ride.dest_lng, ext);
      refresh();
      return;
    }
    setBusy("advance");
    const { error } = await settle(supabase.rpc("advance_ride", { p_ride_id: ride.id }));
    setBusy(null);
    if (error) Alert.alert("Erro", errorMessage(error));
    refresh();
  }

  /** Confirma o embarque com o código da passageira (Velo 32). */
  async function confirmBoarding(code: string) {
    if (!ride) return;
    setCodeBusy(true);
    const r = await startRideWithCode(ride.id, code);
    setCodeBusy(false);
    if (!r.ok) {
      setCodeError(r.message);
      if (r.pause) setCodePausedUntil(Date.now() + 60_000);
      return;
    }
    setCodeOpen(false);
    setCodeError(null);
    setCodePausedUntil(null);
    const ext = rideNav?.id === ride.id && rideNav.mode !== "velo" ? rideNav.mode : null;
    if (ext) openNavigation(ride.dest_lat, ride.dest_lng, ext);
    refresh();
  }

  async function cancelWithReason(reason: string) {
    if (!ride) return;
    setCancelBusy(true);
    let { error } = await supabase.rpc("cancel_ride_v2", { p_ride_id: ride.id, p_reason: reason });
    // servidor sem o Velo 13: usa o cancelamento antigo
    if (error && /cancel_ride_v2|PGRST202/i.test(error.message) && reason !== "passageiro_nao_apareceu") {
      ({ error } = await supabase.rpc("cancel_ride", { p_ride_id: ride.id, p_reason: reason }));
    }
    setCancelBusy(false);
    if (error) return Alert.alert("Não foi possível cancelar", errorMessage(error));
    setCancelOpen(false);
    refresh();
  }

  function reportUnpaid(rideId: string) {
    Alert.alert(
      "O passageiro não pagou?",
      "O valor será cobrado do saldo Velo Coin do passageiro e repassado a você no acerto semanal. A comissão desta corrida não será cobrada. Avisos falsos bloqueiam sua conta.",
      [
        { text: "Voltar", style: "cancel" },
        {
          text: "Confirmar: não pagou",
          style: "destructive",
          onPress: async () => {
            const { error } = await supabase.rpc("report_unpaid", { p_ride_id: rideId });
            if (error) return Alert.alert("Não foi possível registrar", errorMessage(error));
            setPaidAsked(rideId);
            Alert.alert("Registrado", "Vamos cobrar do passageiro. O valor aparece no seu acerto semanal.");
          },
        },
      ],
    );
  }

  const REOFFER_MS = 45000;
  const hasIgnored = Object.keys(ignored).length > 0;
  useEffect(() => {
    if (!hasIgnored) return;
    const t = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(t);
  }, [hasIgnored]);
  const isHidden = (id: string) => {
    const g = ignored[id];
    if (!g) return false;
    return g.times >= 2 || nowTick - g.at < REOFFER_MS;
  };
  // Pacote 62 (B11): sem chave Pix, corrida paga em Pix não vira oferta
  // (antes o motorista aceitava e só descobria no meio da corrida)
  const offerable = hasPix === false ? openRides.filter((r) => r.payment_method !== "pix") : openRides;
  const visibleRides = driver.is_online && !ride ? offerable.filter((r) => !isHidden(r.id)) : [];
  const radarRides = driver.is_online && !ride ? offerable.filter((r) => isHidden(r.id)) : [];
  const skipOffer = (id: string) => {
    // Pacote 62 (cosmético): a voz anuncia de novo quando a oferta volta depois de ignorada
    if (announced.current === id) announced.current = null;
    setIgnored((m) => ({ ...m, [id]: { at: Date.now(), times: (m[id]?.times ?? 0) + 1 } }));
  };
  // destino guardado para o aviso em segundo plano (Waze/Maps aberto por cima)
  useEffect(() => {
    setRideActive(Boolean(ride));
    // P0 segurança (Velo 34): monitora velocidade e zonas de risco nesta corrida
    setSafetyRide(ride ? ride.id : null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa o alerta quando a corrida termina (atribuir null repetido não re-renderiza)
    if (!ride) setSafetyAlert(null);
    if (ride?.status === "in_progress") {
      setRideDestination({ id: ride.id, lat: ride.dest_lat, lng: ride.dest_lng, cash: ride.payment_method === "cash" });
    } else if (!ride) {
      setRideDestination(null);
    }
  }, [ride]);

  // P0 segurança (Velo 34): alerta de velocidade e zonas de risco com o app aberto.
  // checkRideSafety limita sozinho (5 min para velocidade, 30 s para zonas).
  useEffect(() => {
    if (!ride || !position) return;
    if (!["accepted", "arriving", "in_progress"].includes(ride.status)) return;
    checkRideSafety({
      lat: position.lat,
      lng: position.lng,
      speedMps: position.speed ?? null,
      onAlert: (a) => {
        setSafetyAlert(a);
        speak(a.body);
      },
    }).catch(() => {});
  }, [ride, position]);

  // com o app aberto: fala ao chegar perto do destino
  const spokeNear = useRef<string | null>(null);
  useEffect(() => {
    if (!ride || ride.status !== "in_progress" || !position || spokeNear.current === ride.id) return;
    const r = Math.PI / 180;
    const h =
      Math.sin(((ride.dest_lat - position.lat) * r) / 2) ** 2 +
      Math.cos(position.lat * r) * Math.cos(ride.dest_lat * r) * Math.sin(((ride.dest_lng - position.lng) * r) / 2) ** 2;
    if (12742 * Math.asin(Math.sqrt(h)) > 0.4) return;
    spokeNear.current = ride.id;
    speak(
      `Chegando ao destino. Lembre o passageiro de conferir celular, carteira e pertences.${ride.payment_method === "cash" ? " Corrida em dinheiro." : ride.payment_method === "card" ? " Corrida no cartão: deixe a maquininha pronta." : ""}`,
    );
  }, [ride, position]);

  const offerId = visibleRides[0]?.id;
  const announced = useRef<string | null>(null);
  useEffect(() => {
    const r = visibleRides[0];
    if (!r || announced.current === r.id || !settings.announceOffers) return;
    announced.current = r.id;
    // Correção 19/12 (pedido do Riccardo): a voz fala SÓ quanto o
    // motorista recebe (tarifa − comissão; a dinâmica já está na tarifa
    // e o Velo Coin volta como crédito no acerto). O valor que o
    // passageiro paga não é mais falado — como na Uber/99, o motorista
    // ouve o próprio ganho. Sem a comissão calculada no pedido, a voz
    // não fala valor nenhum (antes caía no total do passageiro).
    const net = r.commission_cents != null ? Number(r.fare_cents) - Number(r.commission_cents) : null;
    speak(
      `Nova corrida ${r.category_name ?? "VELO Carro"}.${net != null ? ` Você recebe ${spokenMoney(net)}.` : ""} Embarque a ${Number(r.pickup_km).toFixed(1).replace(".", ",")} quilômetros.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerId, settings.announceOffers]);
  // Pacote 62 (B19): o cartão "Recebeu?" vem da corrida recém-terminada ou
  // da que ficou pendente depois da avaliação (some ao confirmar/avisar)
  const doneRide = finishedRide ?? (!ride && payCheckRide && paidAsked !== payCheckRide.id ? payCheckRide : null);
  const goingToPickup =
    ride && (ride.status === "accepted" || ride.status === "arriving");
  const zoneHere = position ? surgeHere(surge, position) : null;
  const hotspot = position
    ? bestHotspot(
        surge.length ? surge.map((z) => ({ lat: z.lat, lng: z.lng, weight: z.amount_cents })) : heat,
        position,
      )
    : null;
  const bestZone = hotspot && surge.length ? surge.find((z) => z.lat === hotspot.lat && z.lng === hotspot.lng) : null;
  const radarText = [
    openRides.length
      ? `${openRides.length} pedido${openRides.length > 1 ? "s" : ""} na região`
      : "Nenhum pedido aberto agora",
    zoneHere
      ? `você está numa dinâmica +${money(zoneHere.amount_cents)}`
      : hotspot && bestZone
        ? `dinâmica +${money(bestZone.amount_cents)} a ${hotspot.km.toFixed(1).replace(".", ",")} km (${hotspot.dir})`
        : hotspot && hotspot.km >= 0.4
          ? `mais procura a ${hotspot.km.toFixed(1).replace(".", ",")} km (${hotspot.dir})`
          : bgMode === "background"
            ? "pode apagar a tela"
            : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const action = ride ? nextAction[ride.status] : undefined;
  const navTarget = ride
    ? goingToPickup
      ? { lat: ride.origin_lat, lng: ride.origin_lng }
      : { lat: ride.dest_lat, lng: ride.dest_lng }
    : null;
  const { plan, nav } = useNavigation(navTarget, ride ? position : null, voice);
  const etaMin =
    plan && nav
      ? Math.max(
          1,
          Math.round(
            (plan.duration_s * (nav.remaining / Math.max(1, plan.distance_m))) /
              60,
          ),
        )
      : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1 }}>
        <RideMap
          reports={driver.is_online ? reports : null}
          stops={ride?.stops ?? visibleRides[0]?.stops ?? null}
          onReportPress={askStillThere}
          origin={
            ride
              ? goingToPickup
                ? { lat: ride.origin_lat, lng: ride.origin_lng }
                : null
              : position
          }
          destination={
            ride
              ? goingToPickup
                ? null
                : { lat: ride.dest_lat, lng: ride.dest_lng }
              : null
          }
          driver={ride ? position : null}
          route={ride ? plan?.path : null}
          signals={ride ? plan?.signals : null}
          follow={Boolean(ride) && follow && !finishedRide}
          heat={!ride ? heat : null}
          surge={!ride ? surge : null}
          look={settings.mapType}
          radar={driver.is_online && !ride ? position : null}
          requests={driver.is_online && !ride ? openRides.map((r) => ({ lat: r.origin_lat, lng: r.origin_lng })) : null}
          topInset={ride ? 120 : 0}
          bottomInset={sheetVisible + 16}
          centerSignal={centerSignal}
          centerPoint={position}
        />

        {ride && !finishedRide && (
          <SafeAreaView
            edges={["top"]}
            style={styles.navTop}
            pointerEvents="box-none"
          >
            <NavBanner
              nav={nav}
              loading={!plan}
              voice={voice}
              onToggleVoice={() => updateSettings({ voice: !voice })}
            />
            <View style={styles.navTools} pointerEvents="box-none">
              <IconButton
                icon={follow ? "map-outline" : "navigate"}
                label={follow ? "Ver a rota inteira" : "Voltar à navegação"}
                onPress={() => setFollow((f) => !f)}
              />
              <Row gap={10}>
                <Pressable
                  style={styles.reportBtn}
                  onPress={() => setReportOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Reportar um problema no mapa"
                >
                  <MaterialCommunityIcons name="traffic-cone" size={24} color="#FFA800" />
                </Pressable>
                <PanicButton rideId={ride.id} />
              </Row>
            </View>
          </SafeAreaView>
        )}

        <ReportSheet visible={reportOpen} busy={reportBusy} onClose={() => setReportOpen(false)} onReport={sendReport} />

        {/* ganhos do dia + atalhos — Pacote 36: engrenagem de Configuração
            visível na barra superior, igual à do passageiro. Antes, a
            Configuração do motorista só existia no Menu e no botão
            "Ajustes" dentro do painel inferior. */}
        {!(ride && !finishedRide) && (
          <SafeAreaView
            edges={["top"]}
            style={styles.topBar}
            pointerEvents="box-none"
          >
            <Pressable
              style={styles.menuBtn}
              onPress={() => router.push("/menu")}
              accessibilityRole="button"
              accessibilityLabel="Abrir menu: perfil, veículo, documentos e configurações"
            >
              <Icon name="menu" size={24} color={colors.text} />
              {docAlert && <View style={styles.menuDot} />}
            </Pressable>
            <EarningsCarousel
              data={{
                ...earnings,
                rating: Number(driver.rating_avg ?? 0),
                ratingCount: driver.rating_count ?? 0,
              }}
            />
            <Row gap={10}>
              <Pressable
                style={styles.menuBtn}
                onPress={() => router.push("/config")}
                accessibilityRole="button"
                accessibilityLabel="Abrir Configuração: chamadas, voz e mapa, recebimento e documentos"
              >
                <Icon name="settings-outline" size={24} color={colors.text} />
              </Pressable>
              {driver.is_online && (
                <Pressable
                  style={styles.reportBtn}
                  onPress={() => setReportOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Reportar um problema no mapa: trânsito, polícia, acidente e outros"
                >
                  <MaterialCommunityIcons name="traffic-cone" size={24} color="#FFA800" />
                </Pressable>
              )}
            </Row>
          </SafeAreaView>
        )}
        {/* Pacote 57: centralizar na posição do motorista; em
            corrida também retoma o acompanhamento (follow) */}
        <Pressable
          onPress={() => { if (ride) setFollow(true); setCenterSignal((n) => n + 1); }}
          accessibilityRole="button"
          accessibilityLabel="Centralizar mapa na minha localização"
          style={[styles.centerBtn, { bottom: sheetVisible + 16 }]}
        >
          <Icon name="locate" size={24} color={colors.brand} />
        </Pressable>
      </View>

      <MotoChecklist visible={motoOpen} busy={motoBusy} onConfirm={confirmMotoChecklist} onClose={() => setMotoOpen(false)} />

      <DraggableSheet
        variant="blue"
        onVisibleHeight={setSheetVisible}
        hint={!ride && !finishedRide && driver.is_online && !visibleRides.length ? "Puxe para cima para ficar offline" : undefined}
        expandWhen={visibleRides[0]?.id ?? (finishedRide ? `fim-${finishedRide.id}` : null)}
        more={
          !ride && !finishedRide && driver.is_online ? (
            <>
              <Row gap={10}>
                <Button
                  title={`Solicitações${openRides.length ? ` (${openRides.length})` : ""}`}
                  icon="list-outline"
                  variant="secondary"
                  size="md"
                  style={{ flex: 1 }}
                  onPress={() => router.push("/solicitacoes")}
                />
                <Button
                  title="Preferências"
                  icon="options-outline"
                  variant="secondary"
                  size="md"
                  style={{ flex: 1 }}
                  onPress={() => router.push("/preferencias-chamadas")}
                />
              </Row>
              <Button
                title="Ficar offline"
                icon="power"
                variant="secondary"
                onPress={() => toggleOnline(false)}
                loading={busy === "online"}
              />
            </>
          ) : undefined
        }
        footer={
          ride && !finishedRide && action ? (
            <Button
              title={action.title}
              icon={action.icon}
              onPress={advance}
              loading={busy === "advance"}
            />
          ) : undefined
        }
      >
        {doneRide ? (
          <>
            {(doneRide.payment_method === "cash" || doneRide.payment_method === "pix" || doneRide.payment_method === "card") && paidAsked !== doneRide.id && (
              <Card style={{ gap: 12, borderColor: colors.cta }}>
                <Row gap={10}>
                  <Icon name={doneRide.payment_method === "pix" ? "qr-code-outline" : doneRide.payment_method === "card" ? "card-outline" : "cash-outline"} size={24} color={colors.text} />
                  <T v="strong" style={{ flex: 1 }}>
                    Recebeu {money(doneRide.fare_cents - Number(doneRide.coin_used_cents ?? 0))} {paymentIn[doneRide.payment_method]}?
                    {Number(doneRide.coin_used_cents ?? 0) > 0 ? ` (+ ${money(Number(doneRide.coin_used_cents))} em Velo Coin no acerto)` : ""}
                  </T>
                </Row>
                {/* Pacote 62 (B19): prazo visível e coerente com o servidor (3 h) */}
                <T v="caption" style={{ fontSize: 12 }}>
                  {unpaidOpen(doneRide)
                    ? "Se não pagou, avise em até 3 horas depois da corrida. Também dá para avisar pelo histórico."
                    : "O prazo de 3 horas para avisar que não pagou terminou. Se houve problema, fale com a VELO."}
                </T>
                <Row>
                  {unpaidOpen(doneRide) && (
                    <Button
                      title="Não pagou"
                      variant="ghost"
                      size="md"
                      style={{ flex: 1 }}
                      onPress={() => reportUnpaid(doneRide.id)}
                    />
                  )}
                  <Button
                    title="Sim, recebi"
                    variant="brand"
                    size="md"
                    style={{ flex: 1 }}
                    onPress={() => setPaidAsked(doneRide.id)}
                  />
                </Row>
              </Card>
            )}
            {finishedRide && (
              <RateRide
                onBlue
                ride={finishedRide}
                who="o passageiro"
                onDone={() => {
                  // Pacote 62 (B19): pular/enviar a avaliação não apaga o "Recebeu?"
                  // enquanto o pagamento não foi confirmado e o prazo está aberto
                  if (paidAsked !== finishedRide.id && unpaidOpen(finishedRide) && ["cash", "pix", "card"].includes(finishedRide.payment_method)) {
                    setPayCheckRide(finishedRide);
                  }
                  clearFinished();
                }}
              />
            )}
            {/* Correção A6: oferta nova não fica escondida atrás da
                avaliação/"Recebeu?" — aparece logo abaixo, aceitável já. */}
            {driver.is_online && visibleRides[0] && (
              <OfferCard
                key={visibleRides[0].id}
                ride={visibleRides[0]}
                more={visibleRides.length - 1}
                busy={busy === visibleRides[0].id}
                onAccept={() => accept(visibleRides[0].id)}
                onIgnore={() => skipOffer(visibleRides[0].id)}
              />
            )}
          </>
        ) : ride ? (
          /* ---------------- corrida em andamento ---------------- */
          <>
            <GuaranteeCard rideId={ride.id} role="driver" rideStatus={ride.status} />
            <View style={{ gap: 10 }}>
              {/* Pacote 40: título e Cancelar na mesma linha; tempo e forma de pagamento logo abaixo */}
              <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
                <T v="h2" numberOfLines={2} style={{ flex: 1, color: "#FFFFFF" }}>
                  {driverStatusLabel[ride.status]}
                </T>
                <View>
                  {goingToPickup && (
                    <Pressable
                      onPress={() => setCancelOpen(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Cancelar corrida"
                      hitSlop={8}
                      style={styles.cancelChip}
                    >
                      <Icon name="close-circle-outline" size={16} color={colors.danger} />
                      <T style={{ color: colors.danger, fontFamily: fonts.semibold, fontSize: 13 }}>Cancelar</T>
                    </Pressable>
                  )}
                </View>
              </Row>
              <Row gap={8} style={{ flexWrap: "wrap", marginTop: -4 }}>
                {nav && etaMin != null && (
                  <T v="caption" style={{ color: colors.darkMuted }}>
                    {goingToPickup ? "Até o passageiro" : "Até o destino"}: {etaMin} min · {distanceText(nav.remaining)}
                  </T>
                )}
                <Badge
                  label={`Receber ${paymentIn[ride.payment_method]}`}
                  tone="cta"
                  icon={ride.payment_method === "card" ? "card-outline" : ride.payment_method === "pix" ? "qr-code-outline" : "cash-outline"}
                />
              </Row>
              <RideSteps status={ride.status} />
            </View>

            <Card style={{ gap: 14 }}>
              <Row gap={12}>
                {/* Pacote 62 (B4): foto aprovada do passageiro (o servidor já entrega o caminho) */}
                <PhotoAvatar name={ride.passenger?.name} path={ride.passenger?.photo_path} size={48} />
                <View style={{ flex: 1 }}>
                  <T v="strong" numberOfLines={1}>
                    {ride.passenger?.name ?? "Passageiro"}
                  </T>
                  <T v="caption">
                    {ride.passenger?.rating_count
                      ? `★ ${Number(ride.passenger.rating).toFixed(2).replace(".", ",")} · Passageiro VELO`
                      : "Passageiro novo na VELO"}
                  </T>
                </View>
                {/* Pacote 62 (B7): o motorista vê só o ganho dele (sem o total do passageiro) */}
                <View style={{ alignItems: "flex-end" }}>
                  <T v="caption" style={{ fontSize: 12 }}>Seu ganho</T>
                  <T v="money" style={{ fontSize: 22 }}>
                    {money(Number(ride.fare_cents) - Number(ride.commission_cents ?? 0))}
                  </T>
                </View>
              </Row>
              <Route
                from={shortAddress(ride.origin_address)}
                to={shortAddress(ride.dest_address)}
              />
              <Row>
                <Button
                  title={(rideNav?.id === ride.id && rideNav.mode !== "velo" ? rideNav.mode : settings.navApp) === "google" ? "Abrir no Maps" : "Abrir no Waze"}
                  icon="navigate-outline"
                  variant="secondary"
                  size="md"
                  style={{ flex: 1 }}
                  onPress={() =>
                    goingToPickup
                      ? openNavigation(ride.origin_lat, ride.origin_lng, rideNav?.id === ride.id && rideNav.mode !== "velo" ? rideNav.mode : settings.navApp)
                      : openNavigation(ride.dest_lat, ride.dest_lng, rideNav?.id === ride.id && rideNav.mode !== "velo" ? rideNav.mode : settings.navApp)
                  }
                />
                <IconButton
                  icon="chatbubble-ellipses"
                  label="Mensagem para o passageiro"
                  onPress={() => router.push({ pathname: "/chat", params: { ride: ride.id } })}
                />
              </Row>
            </Card>

            {ride.payment_method === "pix" && myPix === false && (
              <Pressable onPress={() => router.push("/pix")} accessibilityRole="button" accessibilityLabel="Cadastrar chave Pix">
                <Card style={{ flexDirection: "row", gap: 10, alignItems: "center", borderColor: colors.warning }}>
                  <Icon name="qr-code-outline" size={20} color={colors.warning} />
                  <T v="caption" style={{ flex: 1 }}>
                    Corrida em Pix e você ainda não cadastrou sua chave. Toque aqui para cadastrar e o passageiro receber o código para pagar.
                  </T>
                </Card>
              </Pressable>
            )}

            {(ride.stops?.length ?? 0) > 0 && (
              <Card style={{ gap: 10 }}>
                <T v="strong">Paradas no caminho</T>
                {(ride.stops ?? []).map((p, i) => (
                  <Row key={i} gap={10}>
                    <View style={styles.stopBadge}>
                      <T style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.ink }}>{i + 1}</T>
                    </View>
                    <T v="caption" numberOfLines={2} style={{ flex: 1 }}>
                      {shortAddress(p.address)}
                    </T>
                    {ride.status === "in_progress" && (
                      <Pressable
                        onPress={() => openNavigation(p.lat, p.lng, settings.navApp)}
                        accessibilityRole="button"
                        accessibilityLabel={`Navegar até a parada ${i + 1}`}
                        hitSlop={8}
                      >
                        <Icon name="navigate" size={22} color={colors.brand} />
                      </Pressable>
                    )}
                  </Row>
                ))}
              </Card>
            )}

            {TAXIMETRO_LIBERADO && ride.status === "in_progress" && <GiroBackMeter ride={ride} />}

            {safetyAlert && (
              <Card style={{ gap: 6, borderColor: colors.warning }}>
                <Row gap={10}>
                  <Icon name="warning-outline" size={20} color={colors.warning} />
                  <View style={{ flex: 1 }}>
                    <T v="strong">{safetyAlert.title}</T>
                    <T v="caption">{safetyAlert.body}</T>
                  </View>
                  <Pressable
                    onPress={() => setSafetyAlert(null)}
                    accessibilityRole="button"
                    accessibilityLabel="Dispensar alerta"
                    hitSlop={8}
                  >
                    <Icon name="close" size={18} color={colors.muted} />
                  </Pressable>
                </Row>
              </Card>
            )}

            <ErrorBoundary
              title="A gravação de áudio falhou"
              message="A gravação de áudio não está disponível nesta corrida. O resto do app continua normal.">
              <RideAudioRecorder rideId={ride.id} role="driver" />
            </ErrorBoundary>

            <CancelSheet
              visible={cancelOpen}
              title="Por que você vai cancelar?"
              warning="Cancelamentos frequentes baixam sua taxa de conclusão e podem bloquear a conta."
              reasons={ride.status === "arriving" ? DRIVER_REASONS : DRIVER_REASONS.slice(1)}
              busy={cancelBusy}
              onClose={() => setCancelOpen(false)}
              onConfirm={cancelWithReason}
            />

            <RideCodeModal
              visible={codeOpen}
              busy={codeBusy}
              error={codeError}
              pausedUntil={codePausedUntil}
              onConfirm={confirmBoarding}
              onClose={() => setCodeOpen(false)}
            />
          </>
        ) : !driver.is_online ? (
          /* ---------------- offline: deslize para ficar online ---------------- */
          <>
            <View style={{ gap: 2, alignItems: "center", paddingVertical: 4 }}>
              <T v="h2" style={{ color: "#FFFFFF" }}>Você está offline</T>
              <T v="caption" style={{ color: colors.darkMuted }}>Deslize para ficar online e receber corridas.</T>
            </View>
            {bizChosen === false && !dismissedCards.has("mei") && (
              <View>
                <Pressable onPress={() => router.push("/perfil")} accessibilityRole="button">
                  <Card style={{ flexDirection: "row", gap: 10, alignItems: "center", padding: 12, paddingRight: 36, borderColor: colors.warning }}>
                    <Icon name="briefcase-outline" size={20} color={colors.warning} />
                    <T v="caption" style={{ flex: 1 }}>
                      Confirme como você dirige: Pessoa Física ou MEI. Toque para escolher — leva menos de um minuto.
                    </T>
                  </Card>
                </Pressable>
                <CardClose onPress={() => dismissCard("mei")} label="Fechar aviso de Pessoa Física ou MEI" />
              </View>
            )}
            {selfie && selfie.mode && selfie.mode !== "off" && !dismissedCards.has(selfieCardKey) && (
              <Card
                style={{
                  gap: 8,
                  padding: 12,
                  paddingRight: 36,
                  borderColor: selfie.blocked || selfie.status === "rejected" ? colors.danger : selfie.status === "approved" ? colors.brand : colors.warning,
                }}>
                <CardClose onPress={() => dismissCard(selfieCardKey)} label="Fechar aviso da selfie" />
                <Row gap={10}>
                  <Icon
                    name={selfie.status === "approved" ? "shield-checkmark-outline" : selfie.blocked ? "lock-closed-outline" : "camera-outline"}
                    size={20}
                    color={selfie.status === "approved" ? colors.brand : selfie.blocked || selfie.status === "rejected" ? colors.danger : colors.warning}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T v="strong" style={{ fontSize: 14 }}>
                      {selfie.blocked
                        ? "Selfie bloqueada por hoje"
                        : selfie.status === "approved"
                          ? "Selfie de hoje aprovada"
                          : selfie.status === "pending"
                            ? "Selfie em análise"
                            : selfie.status === "rejected"
                              ? "Selfie não aceita"
                              : "Selfie do dia pendente"}
                    </T>
                    <T v="caption" style={{ fontSize: 12 }}>
                      {selfie.blocked
                        ? "Três selfies foram recusadas hoje. Tente de novo amanhã ou fale com a VELO."
                        : selfie.status === "approved"
                          ? "Identidade confirmada para hoje. Pode ficar online."
                          : selfie.status === "pending"
                            ? `Tentativa ${Math.max(1, selfie.attempts)} de 3 · a equipe VELO está conferindo. Assim que aprovar, você entra online automaticamente.`
                            : selfie.status === "rejected"
                              ? `Tentativa ${Math.max(1, selfie.attempts)} de 3 recusada${selfie.note ? `: ${selfie.note}` : ""}. Tire outra com o rosto de frente e bem iluminado.`
                              : "Uma selfie por dia confirma que é você dirigindo, antes de ficar online."}
                    </T>
                  </View>
                </Row>
                {!selfie.blocked && selfie.status !== "approved" && selfie.status !== "pending" && (
                  <Button
                    title={selfie.status === "rejected" ? "Tirar outra selfie" : "Tirar selfie do dia"}
                    icon="camera-outline"
                    variant="secondary"
                    size="md"
                    loading={busy === "online"}
                    onPress={() => selfieThenOnline()}
                  />
                )}
              </Card>
            )}
            <SlideToOnline onGoOnline={() => toggleOnline(true)} busy={busy === "online"} busyLabel={onlineStep ?? undefined} />
          </>
        ) : (
          /* ---------------- online, procurando ---------------- */
          <>
            <Row style={{ justifyContent: "space-between" }}>
              <Row gap={12} style={{ flex: 1 }}>
                <RadarIcon count={openRides.length} />
                <View style={{ flex: 1 }}>
                  <T v="h2" style={{ color: "#FFFFFF" }}>
                    {visibleRides.length ? "Corrida chegando" : "Procurando corridas"}
                  </T>
                  <T v="caption" numberOfLines={2} style={{ color: colors.darkMuted }}>
                    {radarText}
                  </T>
                </View>
              </Row>
            </Row>
            {listError && driver.is_online && (
              <Row gap={8} style={{ alignItems: "center" }}>
                <Icon name="warning-outline" size={16} color={colors.warning} />
                <T style={{ flex: 1, fontSize: 13, color: "#FFFFFF" }}>
                  Não deu para buscar as corridas agora.
                </T>
                <Pressable
                  onPress={() => reloadOpenRef.current()}
                  accessibilityRole="button"
                  accessibilityLabel="Tentar buscar as corridas de novo"
                  hitSlop={8}
                >
                  <T style={{ fontSize: 13, fontFamily: fonts.semibold, color: "#00C490" }}>Tentar de novo</T>
                </Pressable>
              </Row>
            )}
            {sendFailing && driver.is_online && (
              <Row gap={8} style={{ alignItems: "center" }}>
                <Icon name="cloud-offline-outline" size={16} color={colors.warning} />
                <T style={{ flex: 1, fontSize: 13, color: "#FFFFFF" }}>
                  Sem conexão: sua posição não está chegando aos passageiros. Confira a internet.
                </T>
              </Row>
            )}
            {debt?.warn && (
              <Pressable onPress={() => router.push("/acerto")} accessibilityRole="button">
                <Card
                  style={{
                    flexDirection: "row",
                    gap: 10,
                    alignItems: "center",
                    padding: 12,
                    borderColor: debt.blocked ? colors.danger : colors.warning,
                  }}
                >
                  <Icon name={debt.blocked ? "lock-closed-outline" : "alert-circle-outline"} size={20} color={debt.blocked ? colors.danger : colors.warning} />
                  <T v="caption" style={{ flex: 1 }}>
                    {debt.blocked
                      ? `Acerto em atraso: ${money(debt.overdue_cents)}. Novas corridas pausadas até acertar.`
                      : `Você tem ${money(debt.overdue_cents)} para acertar com a VELO.`}{" "}
                    Toque para ver.
                  </T>
                </Card>
              </Pressable>
            )}
            <CallRadar rides={radarRides} busyId={busy} onAccept={accept} />

            {bgMode === "screen-only" && (
              <Card
                style={{
                  flexDirection: "row",
                  gap: 10,
                  alignItems: "center",
                  padding: 12,
                  borderColor: colors.warning,
                }}
              >
                <Icon name="warning-outline" size={20} color={colors.warning} />
                <T v="caption" style={{ flex: 1 }}>
                  Neste celular a localização só é enviada com o app aberto na
                  tela.
                </T>
              </Card>
            )}

            {visibleRides[0] && (
              <OfferCard
                key={visibleRides[0].id}
                ride={visibleRides[0]}
                more={visibleRides.length - 1}
                busy={busy === visibleRides[0].id}
                onAccept={() => accept(visibleRides[0].id)}
                onIgnore={() => skipOffer(visibleRides[0].id)}
              />
            )}
          </>
        )}
      </DraggableSheet>
    </View>
  );
}

/* ------------------------------------------------------------------ */

type VehicleKind = "carro" | "moto";

/**
 * Pacote 62 (B3): grava o tipo de veículo. As categorias moram no banco
 * (padrão {carro}) e só o painel muda; o app chama a função
 * set_driver_vehicle_kind (a ser criada no servidor) e, até ela existir,
 * guarda a escolha na conta do motorista para o painel ver.
 */
async function saveVehicleKind(kind: VehicleKind): Promise<string | null> {
  try {
    await supabase.auth.updateUser({ data: { vehicle_kind: kind } });
  } catch {
    // segue: o servidor é a fonte principal
  }
  try {
    const { error } = await supabase.rpc("set_driver_vehicle_kind", { p_kind: kind });
    if (!error) return null;
    if (error.code === "PGRST202" || /set_driver_vehicle_kind/i.test(error.message)) return null;
    return errorMessage(error);
  } catch (e) {
    return errorMessage(e);
  }
}

function DriverOnboarding({
  onDone,
  onLogout,
  mode = "new",
  initial,
  onCancel,
}: {
  onDone: () => void;
  onLogout: () => void;
  /** Pacote 62 (B2b): "fix" = pendente/bloqueado corrigindo os dados */
  mode?: "new" | "fix";
  initial?: Vehicle;
  onCancel?: () => void;
}) {
  const { session } = useAuth();
  const metaKind = (session?.user.user_metadata as { vehicle_kind?: string } | undefined)?.vehicle_kind;
  const [kind, setKind] = useState<VehicleKind>(metaKind === "moto" ? "moto" : "carro");
  const [cnh, setCnh] = useState("");
  const [ear, setEar] = useState(false);
  const [plate, setPlate] = useState(initial?.plate ?? "");
  const [model, setModel] = useState(initial?.model ?? "");
  const [color, setColor] = useState(initial?.color ?? "");
  const [year, setYear] = useState(initial?.year ? String(initial.year) : "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    const y = Number(year);
    if (cnh.replace(/\D/g, "").length < 9)
      return Alert.alert("Informe o número da CNH.");
    if (!ear)
      return Alert.alert(
        "A CNH precisa ter a observação EAR (exerce atividade remunerada).",
      );
    if (!/^[A-Za-z]{3}-?\d[A-Za-z0-9]\d{2}$/.test(plate.trim()))
      return Alert.alert("Placa inválida. Ex.: ABC1D23");
    if (!model.trim() || !color.trim())
      return Alert.alert("Informe modelo e cor do veículo.");
    if (!(y >= 2008 && y <= new Date().getFullYear() + 1))
      return Alert.alert("Ano do veículo inválido.");

    setBusy(true);
    // Pacote 62 (B13): o botão sempre para de girar, com erro visível
    try {
      const { error } = await supabase.rpc("submit_driver_profile", {
        p_cnh_number: cnh.replace(/\D/g, ""),
        p_cnh_has_ear: ear,
        p_plate: plate.replace("-", "").trim(),
        p_model: model.trim(),
        p_color: color.trim(),
        p_year: y,
      });
      if (error) return Alert.alert("Erro ao enviar", errorMessage(error));
      const kindErr = await saveVehicleKind(kind);
      if (kindErr) {
        Alert.alert(
          "Tipo de veículo",
          `Seus dados foram enviados, mas não deu para gravar que você dirige ${kind === "moto" ? "moto" : "carro"}. Avise a VELO em Fale com a VELO.`,
        );
      } else if (mode === "fix") {
        Alert.alert("Dados enviados", "A equipe VELO vai conferir de novo.");
      }
      onDone();
    } catch (e) {
      Alert.alert("Erro ao enviar", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Row style={{ justifyContent: "space-between" }}>
            <Logo height={30} />
            <IconButton
              icon="log-out-outline"
              label="Sair"
              onPress={onLogout}
            />
          </Row>

          {/* Pacote 36: stepper do cadastro do motorista — 1 Cadastro
              (feito, no signup) → 2 Documentos (esta tela) → 3 Aprovação.
              A selfie diária continua sendo pedida antes de ficar online. */}
          {mode === "new" && (
          <Row gap={0} style={{ justifyContent: "space-between" }}>
            {[
              { n: 1, label: "Cadastro", done: true },
              { n: 2, label: "Documentos", done: false },
              { n: 3, label: "Aprovação", done: false },
            ].map((s) => (
              <View key={s.n} style={{ flex: 1, alignItems: "center", gap: 6 }}>
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    backgroundColor: s.n === 2 ? colors.cta : s.done ? colors.brand : colors.surface2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}>
                  {s.done ? (
                    <Icon name="checkmark" size={18} color="#FFFFFF" />
                  ) : (
                    <T style={{ color: s.n === 2 ? "#FFFFFF" : colors.muted, fontFamily: fonts.bold, fontSize: 14 }}>{s.n}</T>
                  )}
                </View>
                <T
                  style={{
                    fontSize: 12,
                    fontFamily: s.n === 2 ? fonts.semibold : fonts.medium,
                    color: s.n === 2 ? colors.text : colors.muted,
                    textAlign: "center",
                  }}>
                  {s.label}
                </T>
              </View>
            ))}
          </Row>
          )}

          <View style={{ gap: 6 }}>
            {mode === "new" && <T v="overline">ETAPA 2 DE 3</T>}
            <T v="title">{mode === "fix" ? "Corrigir dados do cadastro" : "Documentos e veículo"}</T>
            <T v="caption" style={{ fontSize: 15 }}>
              {mode === "fix"
                ? "Digite a CNH de novo e confira o veículo. Os dados voltam para a equipe VELO conferir."
                : "A equipe VELO confere esses dados antes de liberar as corridas."}
            </T>
          </View>

          <Card style={{ gap: 14 }}>
            <Row gap={8}>
              <Icon name="id-card-outline" size={20} color={colors.brand} />
              <T v="h2">Sua CNH</T>
            </Row>
            <Input
              label="Número da CNH"
              icon="keypad-outline"
              value={cnh}
              onChangeText={setCnh}
              keyboardType="number-pad"
            />
            <Checkbox checked={ear} onChange={setEar}>
              <T v="body">
                Minha CNH tem a observação “exerce atividade remunerada” (EAR).
              </T>
            </Checkbox>
          </Card>

          <Card style={{ gap: 14 }}>
            <Row gap={8}>
              <Icon name={kind === "moto" ? "bicycle-outline" : "car-sport-outline"} size={20} color={colors.brand} />
              <T v="h2">Seu veículo</T>
            </Row>
            {/* Pacote 62 (B3): carro ou moto define as corridas que você recebe */}
            <Segmented<VehicleKind>
              value={kind}
              onChange={setKind}
              options={[
                { key: "carro", label: "Carro", icon: "car-outline" },
                { key: "moto", label: "Moto", icon: "bicycle-outline" },
              ]}
            />
            {kind === "moto" && (
              <T v="caption" style={{ fontSize: 13 }}>
                Moto: antes de ficar online o app pede o checklist de segurança (capacete, calça e calçado).
              </T>
            )}
            <Input
              label="Placa"
              icon="pricetag-outline"
              value={plate}
              onChangeText={setPlate}
              autoCapitalize="characters"
              placeholder="ABC1D23"
            />
            <Input
              label="Modelo"
              icon="car-outline"
              value={model}
              onChangeText={setModel}
              placeholder={kind === "moto" ? "Ex.: CG 160" : "Ex.: Onix"}
            />
            <Row gap={12}>
              <View style={{ flex: 1 }}>
                <Input
                  label="Cor"
                  value={color}
                  onChangeText={setColor}
                  placeholder="Ex.: Prata"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Input
                  label="Ano"
                  value={year}
                  onChangeText={setYear}
                  keyboardType="number-pad"
                  placeholder="2020"
                />
              </View>
            </Row>
          </Card>

          <Button
            title={mode === "fix" ? "Reenviar para análise" : "Enviar para análise"}
            icon="send"
            onPress={submit}
            loading={busy}
          />
          {onCancel && <Button title="Voltar sem alterar" variant="ghost" onPress={onCancel} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/* ------------------------------------------------------------------ */

/** Taxímetro Giro-Back: compensação do motorista contada só com passageiro a bordo. */
function GiroBackMeter({
  ride,
}: {
  ride: { meter_km: number; started_at: string | null };
}) {
  const [rates, setRates] = useState<{ km: number; min: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    supabase
      .from("fare_settings")
      .select("giroback_per_km_cents, giroback_per_min_cents")
      .single()
      .then(({ data }) => {
        if (data)
          setRates({
            km: data.giroback_per_km_cents,
            min: data.giroback_per_min_cents,
          });
      });
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const km = Number(ride.meter_km ?? 0);
  const secs = ride.started_at
    ? Math.max(
        0,
        Math.floor((now - new Date(ride.started_at).getTime()) / 1000),
      )
    : 0;
  const minutes = Math.max(1, Math.ceil(secs / 60));
  const cents = rates ? Math.round(km * rates.km) + minutes * rates.min : 0;
  const clock = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;

  return (
    <View
      style={styles.meter}
      accessibilityLabel={`Giro-Back ${money(cents)}, ${km.toFixed(1)} quilômetros`}
    >
      <Row style={{ justifyContent: "space-between" }}>
        <Row gap={6}>
          <Icon name="speedometer-outline" size={18} color={colors.brand} />
          <T v="overline" style={{ color: colors.brand }}>
            GIRO-BACK
          </T>
        </Row>
        <T v="caption" style={{ fontSize: 12 }}>
          com passageiro a bordo
        </T>
      </Row>
      <T v="display" style={styles.meterValue}>
        + {money(cents)}
      </T>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="strong" style={styles.meterNum}>
          {km.toFixed(2)} km
        </T>
        <T v="strong" style={styles.meterNum}>
          {clock}
        </T>
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({
  centerBtn: { position: "absolute", right: 16, width: 50, height: 50, borderRadius: 25, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", elevation: 5, shadowColor: "#06103A", shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  navTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 10,
  },
  navTools: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  stopBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  // Pacote 39: botões redondos com aparência Liquid Glass
  reportBtn: glassCircleDark,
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
  },
  earnings: {
    backgroundColor: colors.ink,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 8,
    alignItems: "center",
    minWidth: 150,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  earnMoney: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24, color: "#FFFFFF" },
  cancelChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#FDECEC",
  },
  menuBtn: glassCircle,
  menuDot: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  onlineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.brand,
    borderWidth: 3,
    borderColor: "rgba(0,205,149,0.3)",
  },
  offer: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
  },
  statusIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "rgba(255,214,10,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  meter: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.brand,
    padding: 16,
    gap: 6,
  },
  meterValue: {
    color: colors.brand,
    fontSize: 36,
    lineHeight: 42,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  meterNum: { fontFamily: fonts.semibold, fontVariant: ["tabular-nums"] },
});

/** Zona da dinâmica onde o motorista está agora (a de maior valor). */
function surgeHere(zones: SurgeZone[], p: { lat: number; lng: number }) {
  let best: SurgeZone | null = null;
  for (const z of zones) {
    const r = Math.PI / 180;
    const h =
      Math.sin(((z.lat - p.lat) * r) / 2) ** 2 +
      Math.cos(p.lat * r) * Math.cos(z.lat * r) * Math.sin(((z.lng - p.lng) * r) / 2) ** 2;
    if (12742 * Math.asin(Math.sqrt(h)) <= Number(z.radius_km) && (!best || z.amount_cents > best.amount_cents)) best = z;
  }
  return best;
}
