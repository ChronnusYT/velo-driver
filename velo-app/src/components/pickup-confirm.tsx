import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RideMap, type MapLook } from '@/components/ride-map';
import { Button, colors, fonts, Icon, T } from '@/components/ui';
import { reverseGeocode } from '@/lib/geo';
import { kmBetween, kmLabel } from '@/lib/trip-draft';
import type { Place } from '@/lib/types';

/**
 * Pacote 58 — "Confirme o local de embarque" (padrão dos apps grandes).
 * Abre depois de escolher o destino: mapa em tela cheia com o pino fixo
 * no centro, balão "Embarque aqui" e o pino sobe enquanto o dedo arrasta.
 * Ao soltar, o endereço do ponto aparece no cartão de baixo. Confirmar
 * fixa o embarque e segue para a escolha da categoria.
 */
type LatLng = { lat: number; lng: number };

/** ponto arredondado (~11 m) para o cache de endereço da tela */
function cacheKey(lat: number, lng: number) {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export function PickupConfirm({
  start,
  myPos,
  look,
  onConfirm,
  onBack,
  onSearch,
}: {
  /** ponto inicial do pino (embarque atual) */
  start: Place;
  /** posição real do GPS, para o botão de centralizar e o aviso de distância */
  myPos: Place | null;
  look?: MapLook;
  onConfirm: (place: Place) => void;
  onBack: () => void;
  /** digitar o endereço de embarque */
  onSearch: () => void;
}) {
  const [center, setCenter] = useState<LatLng>({ lat: start.lat, lng: start.lng });
  const [address, setAddress] = useState(start.address ?? '');
  const [loading, setLoading] = useState(!start.address);
  const [dragging, setDragging] = useState(false);
  const [recenter, setRecenter] = useState(0);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lift] = useState(() => new Animated.Value(0));

  // o pino sobe ao arrastar e desce ao soltar
  useEffect(() => {
    Animated.spring(lift, { toValue: dragging ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: dragging ? 0 : 8 }).start();
  }, [dragging, lift]);

  // botão voltar do Android = voltar desta etapa
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  // Pacote 62 (Bug 1): o mapa recebe o ponto inicial uma vez só (objeto
  // estável); a última coordenada buscada e o cache evitam buscar o mesmo
  // endereço de novo.
  const [pickerCenter] = useState(() => ({ lat: start.lat, lng: start.lng }));
  const lastFetched = useRef<LatLng | null>(start.address ? { lat: start.lat, lng: start.lng } : null);
  const [cache] = useState(() => {
    const m = new Map<string, string>();
    if (start.address) m.set(cacheKey(start.lat, start.lng), start.address);
    return m;
  });

  /**
   * Busca o endereço de um ponto. Regras do Pacote 62:
   * - a 25 m ou menos da última coordenada buscada: não busca nem mexe no texto;
   * - ponto arredondado já buscado nesta tela: usa o cache, sem chamar o serviço;
   * - durante a busca o último endereço válido continua na tela; só troca por
   *   endereço novo não vazio (erro ou vazio mantém o anterior).
   */
  function lookup(p: LatLng, delay: number) {
    if (lastFetched.current && kmBetween(lastFetched.current, p) <= 0.025) return;
    const key = cacheKey(p.lat, p.lng);
    const hit = cache.get(key);
    lastFetched.current = p;
    if (hit) {
      seq.current += 1;
      if (timer.current) clearTimeout(timer.current);
      setAddress(hit);
      setLoading(false);
      return;
    }
    const my = ++seq.current;
    if (timer.current) clearTimeout(timer.current);
    setLoading(true);
    timer.current = setTimeout(async () => {
      let a = '';
      try {
        a = (await reverseGeocode(p.lat, p.lng)).trim();
      } catch {
        a = '';
      }
      if (my !== seq.current) return;
      if (a) {
        cache.set(key, a);
        setAddress(a);
      } else {
        // falhou: libera nova tentativa neste ponto e mantém o texto anterior
        lastFetched.current = null;
      }
      setLoading(false);
    }, delay);
  }

  useEffect(() => {
    // fora do corpo do efeito: a busca mexe no estado da tela
    const first = setTimeout(() => {
      if (!start.address) lookup({ lat: start.lat, lng: start.lng }, 0);
    }, 0);
    return () => {
      clearTimeout(first);
      seq.current += 1;
      if (timer.current) clearTimeout(timer.current);
    };
    // só no primeiro ponto; os seguintes vêm do arrasto ou do centralizar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // chamado só quando o DEDO move o mapa (ride-map confere userInteraction)
  function onCenterChange(p: LatLng) {
    setDragging(false);
    setCenter(p);
    lookup(p, 300);
  }

  // centralizar: move a câmera e atualiza o endereço uma vez, explicitamente
  function recenterOnMe() {
    if (!myPos) return;
    setRecenter((n) => n + 1);
    const p = { lat: myPos.lat, lng: myPos.lng };
    setCenter(p);
    if (myPos.address && myPos.address.trim()) {
      lastFetched.current = p;
      cache.set(cacheKey(p.lat, p.lng), myPos.address);
      seq.current += 1;
      setAddress(myPos.address);
      setLoading(false);
    } else {
      lookup(p, 0);
    }
  }

  const parts = address.split(',').map((x) => x.trim()).filter(Boolean);
  const street = parts[0] || 'Ponto no mapa';
  const rest = parts.slice(1, 3).join(', ');
  const farKm = myPos ? kmBetween(center, myPos) : 0;

  function confirm() {
    onConfirm({
      lat: center.lat,
      lng: center.lng,
      address: address || `Ponto no mapa (${center.lat.toFixed(5)}, ${center.lng.toFixed(5)})`,
    });
  }

  const pinY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -14] });
  const shadowScale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.6] });

  return (
    <View style={styles.overlay}>
      <RideMap
        pickerCenter={pickerCenter}
        onCenterChange={onCenterChange}
        onCenterMoveStart={() => setDragging(true)}
        centerSignal={recenter}
        centerPoint={myPos ?? undefined}
        look={look}
      />

      {/* pino fixo no centro da tela: a ponta marca o ponto */}
      <View pointerEvents="none" style={styles.pinWrap}>
        <Animated.View style={{ alignItems: 'center', transform: [{ translateY: pinY }] }}>
          <View style={styles.bubble}>
            {loading && !address && !dragging ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <T style={styles.bubbleTxt}>{dragging ? 'Solte no local' : 'Embarque aqui'}</T>
            )}
          </View>
          <View style={styles.bubbleTip} />
          <View style={styles.stick} />
          <View style={styles.head} />
        </Animated.View>
        <Animated.View style={[styles.groundShadow, { transform: [{ scaleX: shadowScale }] }]} />
      </View>

      <SafeAreaView edges={['top']} style={styles.top} pointerEvents="box-none">
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Voltar" style={styles.round}>
          <Icon name="arrow-back" size={24} color={colors.text} />
        </Pressable>
      </SafeAreaView>

      <SafeAreaView edges={['bottom']} style={styles.bottom} pointerEvents="box-none">
        {myPos && (
          <Pressable
            onPress={recenterOnMe}
            accessibilityRole="button"
            accessibilityLabel="Voltar o pino para a minha localização"
            style={[styles.round, styles.locate]}>
            <Icon name="locate" size={24} color={colors.brand} />
          </Pressable>
        )}
        <View style={styles.card}>
          <View style={styles.grabber} />
          <T v="h2" style={{ color: colors.text }}>Confirme o local de embarque</T>
          <T v="caption" style={{ color: colors.muted, marginTop: -6 }}>
            Arraste o mapa para deixar o pino no ponto exato.
          </T>
          <Pressable
            onPress={onSearch}
            accessibilityRole="button"
            accessibilityLabel="Buscar endereço de embarque"
            style={({ pressed }) => [styles.addr, pressed && { opacity: 0.85 }]}>
            <View style={styles.addrDot} />
            <View style={{ flex: 1 }}>
              {loading && !address ? (
                <T v="strong" style={{ color: colors.muted }}>Buscando endereço…</T>
              ) : (
                <>
                  <T v="strong" numberOfLines={1} style={{ color: colors.text }}>{street}</T>
                  {!!rest && (
                    <T v="caption" numberOfLines={1} style={{ color: colors.muted }}>{rest}</T>
                  )}
                </>
              )}
            </View>
            <Icon name="search" size={20} color={colors.muted} />
          </Pressable>
          {farKm > 0.15 && !loading && (
            <View style={styles.farRow}>
              <Icon name="walk-outline" size={16} color={colors.warning} />
              <T style={styles.farTxt}>Esse ponto fica a {kmLabel(farKm)} de você.</T>
            </View>
          )}
          <Button title="Confirmar embarque" onPress={confirm} disabled={loading || dragging} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const PIN_H = 34 + 8 + 22 + 16; // balão + ponta + haste + cabeça

const styles = StyleSheet.create({
  overlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg, zIndex: 50, elevation: 50 },
  pinWrap: { position: 'absolute', left: 0, right: 0, top: '50%', marginTop: -PIN_H + 8, alignItems: 'center' },
  bubble: {
    minWidth: 120,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    backgroundColor: '#0A1F44',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 4px 10px rgba(6,16,58,0.30)',
  },
  bubbleTxt: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 14 },
  bubbleTip: {
    width: 10,
    height: 10,
    marginTop: -5,
    backgroundColor: '#0A1F44',
    transform: [{ rotate: '45deg' }],
  },
  stick: { width: 3, height: 22, backgroundColor: '#0A1F44', marginTop: -2 },
  head: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#17D386',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    marginTop: -2,
    boxShadow: '0 2px 4px rgba(6,16,58,0.35)',
  },
  groundShadow: { width: 14, height: 5, borderRadius: 3, backgroundColor: 'rgba(6,16,58,0.30)', marginTop: -3 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 8 },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 3px 10px rgba(6,16,58,0.22)',
  },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  locate: { alignSelf: 'flex-end', marginRight: 16, marginBottom: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    gap: 14,
    boxShadow: '0 -4px 16px rgba(6,16,58,0.15)',
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 2 },
  addr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  addrDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#17D386', borderWidth: 2, borderColor: '#0A1F44' },
  farRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -4 },
  farTxt: { fontSize: 13, color: colors.warning, flex: 1 },
});
