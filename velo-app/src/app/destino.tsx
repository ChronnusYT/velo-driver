import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RideMap } from '@/components/ride-map';
import { Button, Icon, T, colors, fonts } from '@/components/ui';
import { getCurrentPosition, reverseGeocode, searchPlaces } from '@/lib/geo';
import {
  addRecentPlace,
  getRecentPlaces,
  getSavedPlaces,
  isValidBrazilPlace,
  kmBetween,
  kmLabel,
  savePlace,
  setTripDraft,
  useTripDraft,
  type SavedPlaces,
} from '@/lib/trip-draft';
import type { Place } from '@/lib/types';

type Field = 'origin' | 'stop0' | 'stop1' | 'dest';

const title = (p: Place) => p.address.split(',')[0];
const subtitle = (p: Place) => p.address.split(',').slice(1, 4).join(',').trim();

function invalidPlaceAlert() {
  Alert.alert('Local inválido', 'Esse ponto parece fora do Brasil. Confira o endereço e tente de novo.');
}

/**
 * "Planeje sua próxima viagem" (como na Uber): embarque, até 2 paradas e destino em
 * tela cheia, com sugestões logo abaixo — o teclado nunca cobre a busca.
 */
export default function Destino() {
  const draft = useTripDraft();
  const [origin, setOrigin] = useState<Place | null>(draft.origin);
  const [stops, setStops] = useState<(Place | null)[]>(draft.stops);
  const [dest, setDest] = useState<Place | null>(null);
  const [field, setField] = useState<Field>('dest');
  const [texts, setTexts] = useState<Record<Field, string>>({
    origin: draft.origin?.address ? title(draft.origin) : '',
    stop0: draft.stops[0] ? title(draft.stops[0]) : '',
    stop1: draft.stops[1] ? title(draft.stops[1]) : '',
    dest: '',
  });
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const searchSeq = useRef(0);
  const [saveAs, setSaveAs] = useState<'home' | 'work' | null>(null);
  const [saved, setSaved] = useState<SavedPlaces>(() => getSavedPlaces());
  const [recent] = useState<Place[]>(() => getRecentPlaces());
  const inputs = useRef<Partial<Record<Field, TextInputInstance | null>>>({});
  // Pacote 53: selecionar embarque/destino arrastando o mapa (pino
  // fixo no centro). null = seletor fechado; voltar não muda nada.
  const [picker, setPicker] = useState<{
    field: 'origin' | 'dest';
    center: { lat: number; lng: number };
    address: string;
    loading: boolean;
  } | null>(null);
  const pickerSeq = useRef(0);
  const pickerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const query = texts[field];
  // Pacote 55: posição real do aparelho. A distância dos recentes e
  // o viés da busca seguem onde o usuário ESTÁ, não um embarque
  // antigo de outra cidade que tenha ficado no rascunho.
  const [myPos, setMyPos] = useState<Place | null>(null);
  useEffect(() => {
    let alive = true;
    getCurrentPosition()
      .then(async (pos) => {
        const place = { ...pos, address: await reverseGeocode(pos.lat, pos.lng) };
        if (alive) setMyPos(place);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const here = myPos ?? origin ?? draft.origin;
  const originFarKm = origin && myPos ? kmBetween(origin, myPos) : 0;
  const originFar = !!origin && !!myPos && originFarKm > 50;
  function useMyLocation() {
    if (!myPos) return;
    setOrigin(myPos);
    setTexts((t) => ({ ...t, origin: title(myPos) }));
    if (!finish(myPos, stops, dest)) focus('dest');
  }

  // busca com espera de 400 ms
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) return;
    const seq = ++searchSeq.current;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const found = await searchPlaces(q, here);
        if (seq !== searchSeq.current) return;
        setResults(found);
        setSearchFailed(false);
      } catch {
        if (seq !== searchSeq.current) return;
        setResults([]);
        setSearchFailed(true);
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [query, here]);

  function finish(o: Place | null, s: (Place | null)[], d: Place | null) {
    const filled = s.filter((x): x is Place => x != null);
    if (!o || !d || filled.length !== s.length) return false;
    if (!isValidBrazilPlace(o) || !isValidBrazilPlace(d)) {
      invalidPlaceAlert();
      return false;
    }
    addRecentPlace(d);
    setTripDraft({ origin: o, stops: filled, destination: d });
    router.back();
    return true;
  }

  function choose(p: Place, forField: Field = field) {
    if (saveAs) {
      savePlace(saveAs, p);
      setSaved(getSavedPlaces());
      Alert.alert(saveAs === 'home' ? 'Casa salva' : 'Trabalho salvo', title(p));
      setSaveAs(null);
      setTexts((t) => ({ ...t, dest: '' }));
      setResults([]);
      return;
    }
    if (!isValidBrazilPlace(p)) {
      setResults([]);
      invalidPlaceAlert();
      return;
    }
    setResults([]);
    setTexts((t) => ({ ...t, [forField]: title(p) }));
    if (forField === 'origin') {
      setOrigin(p);
      if (!finish(p, stops, dest)) focus(dest ? nextEmpty(stops) : 'dest');
    } else if (forField === 'dest') {
      setDest(p);
      if (!finish(origin, stops, p)) focus(nextEmpty(stops) ?? 'dest');
    } else {
      const i = forField === 'stop0' ? 0 : 1;
      const next = stops.map((x, k) => (k === i ? p : x));
      setStops(next);
      if (!finish(origin, next, dest)) focus(nextEmpty(next) ?? 'dest');
    }
  }

  // Pacote 53: abre o seletor no mapa centrado no ponto atual do
  // campo (embarque: o embarque de agora; destino: o destino já
  // escolhido ou o embarque). Sem ponto conhecido, Natal (mesmo
  // centro inicial do mapa do passageiro).
  function openPicker(f: 'origin' | 'dest') {
    const start =
      f === 'origin' ? (origin ?? here) : (dest ?? origin ?? here);
    const center = start
      ? { lat: start.lat, lng: start.lng }
      : { lat: -5.7945, lng: -35.211 };
    setField(f);
    setPicker({ field: f, center, address: start?.address ?? '', loading: !start?.address });
    lookupPickerAddress(center);
  }
  // endereço do centro do mapa, com espera curta (debounce) depois
  // que o mapa para de se mover; resposta antiga não sobrescreve
  function lookupPickerAddress(center: { lat: number; lng: number }) {
    const seq = ++pickerSeq.current;
    if (pickerTimer.current) clearTimeout(pickerTimer.current);
    pickerTimer.current = setTimeout(async () => {
      const address = await reverseGeocode(center.lat, center.lng);
      if (seq !== pickerSeq.current) return;
      setPicker((p) =>
        p && p.center.lat === center.lat && p.center.lng === center.lng
          ? { ...p, address, loading: false }
          : p,
      );
    }, 350);
  }
  function onPickerCenter(center: { lat: number; lng: number }) {
    setPicker((p) => (p ? { ...p, center, loading: true } : p));
    lookupPickerAddress(center);
  }
  function closePicker() {
    pickerSeq.current += 1;
    if (pickerTimer.current) clearTimeout(pickerTimer.current);
    setPicker(null);
  }
  function confirmPicker() {
    if (!picker) return;
    const place: Place = {
      lat: picker.center.lat,
      lng: picker.center.lng,
      address:
        picker.address ||
        `Ponto no mapa (${picker.center.lat.toFixed(5)}, ${picker.center.lng.toFixed(5)})`,
    };
    if (!isValidBrazilPlace(place)) {
      invalidPlaceAlert();
      return;
    }
    const f = picker.field;
    closePicker();
    // segue o fluxo normal do campo (estimativa recalcula na tela do
    // passageiro quando embarque/destino fecham a viagem)
    choose(place, f);
  }

  const nextEmpty = (s: (Place | null)[]): Field | null => (s[0] == null && s.length > 0 ? 'stop0' : s[1] == null && s.length > 1 ? 'stop1' : null);
  function focus(f: Field | null) {
    if (!f) return;
    setField(f);
    setTimeout(() => inputs.current[f]?.focus(), 50);
  }

  function openSaveAs(kind: 'home' | 'work') {
    setSaveAs(kind);
    setTexts((t) => ({ ...t, dest: '' }));
    setResults([]);
    setSearchFailed(false);
    focus('dest');
  }

  function addStop() {
    if (stops.length >= 2) return Alert.alert('Paradas', 'Você pode incluir no máximo 2 paradas.');
    const next = [...stops, null];
    setStops(next);
    focus(next.length === 1 ? 'stop0' : 'stop1');
  }
  function removeStop(i: number) {
    const next = stops.filter((_, k) => k !== i);
    setStops(next);
    setTexts((t) => ({ ...t, stop0: next[0] ? title(next[0]) : '', stop1: next[1] ? title(next[1]) : '' }));
    focus('dest');
  }

  const showList = query.trim().length >= 3 ? results : [];
  const placeRow = (p: Place, icon: 'time-outline' | 'location-outline' | 'home-outline' | 'briefcase-outline', key: string) => (
    <Pressable key={key} onPress={() => choose(p)} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}>
      <View style={styles.rowIcon}>
        <Icon name={icon} size={22} color={colors.text} />
        {here && <T style={styles.km}>{kmLabel(kmBetween(here, p))}</T>}
      </View>
      <View style={styles.rowText}>
        <T v="strong" numberOfLines={1}>
          {title(p)}
        </T>
        <T v="caption" numberOfLines={1}>
          {subtitle(p)}
        </T>
      </View>
    </Pressable>
  );

  const fieldInput = (f: Field, placeholder: string, last = false) => (
    <View style={[styles.inputLine, !last && styles.inputDivider]}>
      <TextInput
        ref={(r) => {
          inputs.current[f] = r;
        }}
        value={texts[f]}
        onChangeText={(v) => setTexts((t) => ({ ...t, [f]: v }))}
        onFocus={() => setField(f)}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={[styles.input, field === f && { color: colors.text }]}
        autoCorrect={false}
        autoFocus={f === 'dest'}
        selectTextOnFocus
        accessibilityLabel={placeholder}
        returnKeyType="search"
      />
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={styles.header}>
          <Pressable
            onPress={() => (saveAs ? (setSaveAs(null), setTexts((t) => ({ ...t, dest: '' })), setResults([])) : router.back())} accessibilityRole="button" accessibilityLabel="Voltar" style={styles.back}>
            <Icon name="arrow-back" size={26} color={colors.text} />
          </Pressable>
          <T style={styles.title}>{saveAs ? (saveAs === 'home' ? 'Endereço da sua casa' : 'Endereço do trabalho') : 'Planeje sua próxima viagem'}</T>
        </View>

        {/* Pacote 43: saíram os botões "Ir agora" e "Para mim", que só avisavam "chega em breve" */}

        <View style={styles.boxRow}>
          <View style={styles.box}>
            <View style={styles.rail}>
              <View style={styles.dotStart} />
              {stops.map((_, i) => (
                <View key={i} style={{ alignItems: 'center' }}>
                  <View style={styles.railLine} />
                  <View style={styles.dotStop} />
                </View>
              ))}
              <View style={styles.railLine} />
              <View style={styles.dotEnd} />
            </View>
            <View style={{ flex: 1 }}>
              {!saveAs && fieldInput('origin', 'Local de embarque')}
              {!saveAs &&
                stops.map((_, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>{fieldInput(i === 0 ? 'stop0' : 'stop1', `Parada ${i + 1}`)}</View>
                    <Pressable onPress={() => removeStop(i)} accessibilityRole="button" accessibilityLabel={`Remover parada ${i + 1}`} hitSlop={10} style={{ paddingHorizontal: 8 }}>
                      <Icon name="close" size={20} color={colors.muted} />
                    </Pressable>
                  </View>
                ))}
              {fieldInput('dest', saveAs ? 'Digite o endereço' : 'Para onde?', true)}
            </View>
          </View>
          {!saveAs && (
            <Pressable onPress={addStop} accessibilityRole="button" accessibilityLabel="Adicionar parada" style={[styles.plus, stops.length >= 2 && { opacity: 0.35 }]}>
              <Icon name="add" size={28} color={colors.text} />
            </Pressable>
          )}
        </View>

        {!saveAs && (
          <T v="caption" style={{ paddingHorizontal: 16, paddingBottom: 8, fontSize: 12 }}>
            Busque qualquer cidade do Brasil — por exemplo Natal, Fortaleza ou João Pessoa. Para endereço em outra cidade, inclua a cidade no texto.
          </T>
        )}
        {!saveAs && originFar && (
          <Pressable onPress={useMyLocation} accessibilityRole="button" accessibilityLabel="Usar minha localização atual como embarque" style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: colors.warningBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="navigate" size={18} color={colors.warning} />
            <T style={{ flex: 1, fontSize: 13 }}>
              O embarque está a {kmLabel(originFarKm)} de você. Toque para usar sua localização atual.
            </T>
          </Pressable>
        )}

        {/* Pacote 53: selecionar o ponto arrastando o mapa, sem digitar */}
        <View style={styles.pickerRow}>
          {!saveAs && (
            <Pressable
              onPress={() => openPicker('origin')}
              accessibilityRole="button"
              accessibilityLabel="Selecionar local de embarque no mapa"
              style={({ pressed }) => [styles.pickerBtn, pressed && { backgroundColor: colors.surface }]}>
              <Icon name="map-outline" size={20} color={colors.brand} />
              <T v="strong" style={{ fontSize: 14 }}>Selecionar embarque no mapa</T>
            </Pressable>
          )}
          <Pressable
            onPress={() => openPicker('dest')}
            accessibilityRole="button"
            accessibilityLabel={saveAs ? 'Selecionar endereço no mapa' : 'Selecionar destino no mapa'}
            style={({ pressed }) => [styles.pickerBtn, pressed && { backgroundColor: colors.surface }]}>
            <Icon name="map-outline" size={20} color={colors.brand} />
            <T v="strong" style={{ fontSize: 14 }}>{saveAs ? 'Selecionar no mapa' : 'Selecionar destino no mapa'}</T>
          </Pressable>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
          {!saveAs && showList.length === 0 && (
            <View style={styles.savedRow}>
              <Pressable
                style={styles.saved}
                onPress={() => (saved.home ? choose(saved.home) : openSaveAs('home'))}
                onLongPress={() => openSaveAs('home')}
                accessibilityRole="button">
                <Icon name="home-outline" size={24} color={colors.text} />
                <T v="strong">{saved.home ? 'Casa' : 'Adicionar casa'}</T>
              </Pressable>
              <Pressable
                style={styles.saved}
                onPress={() => (saved.work ? choose(saved.work) : openSaveAs('work'))}
                onLongPress={() => openSaveAs('work')}
                accessibilityRole="button">
                <Icon name="briefcase-outline" size={24} color={colors.text} />
                <T v="strong">{saved.work ? 'Trabalho' : 'Adicionar trabalho'}</T>
              </Pressable>
            </View>
          )}
          {saveAs && showList.length === 0 && query.trim().length < 3 && (
            <View style={{ paddingHorizontal: 20, paddingVertical: 14, gap: 6 }}>
              <T v="strong">{saveAs === 'home' ? 'Onde fica sua casa?' : 'Onde fica seu trabalho?'}</T>
              <T v="caption" style={{ lineHeight: 19 }}>
                Digite rua, número e cidade — por exemplo “Rua Georgino Avelino, 409, Parnamirim”. Toque num resultado
                para salvar; depois ele vira atalho nesta tela. Voltar não salva nada.
              </T>
            </View>
          )}
          {saveAs && showList.length === 0 && here && (
            <Pressable
              onPress={() => choose(here)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}>
              <View style={styles.rowIcon}>
                <Icon name="navigate-outline" size={22} color={colors.text} />
              </View>
              <View style={styles.rowText}>
                <T v="strong" numberOfLines={1}>Usar meu local de embarque atual</T>
                <T v="caption" numberOfLines={1}>{here.address}</T>
              </View>
            </Pressable>
          )}
          {searching && <ActivityIndicator color={colors.brand} style={{ marginVertical: 12 }} />}
          {!searching && query.trim().length >= 3 && showList.length === 0 && (
            <T v="caption" style={{ padding: 20, textAlign: 'center' }}>
              {searchFailed ? 'A busca falhou agora. Confira a internet e tente de novo.' : 'Nenhum endereço encontrado. Tente incluir a cidade e a UF.'}
            </T>
          )}
          {showList.map((p, i) => placeRow(p, 'location-outline', `r${i}`))}
          {showList.length === 0 && query.trim().length < 3 && recent.map((p, i) => placeRow(p, 'time-outline', `h${i}`))}
          {showList.length === 0 && !saveAs && recent.length === 0 && (
            <T v="caption" style={{ padding: 20, textAlign: 'center' }}>
              Digite o destino. Toque no + para incluir paradas no caminho. Segure Casa ou Trabalho para trocar o endereço salvo.
            </T>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Pacote 53: seletor no mapa — pino VELO fixo no centro, o mapa
          arrasta por baixo e o endereço atualiza quando ele para.
          Confirmar usa o ponto; voltar não muda nada. */}
      {picker && (
        <View style={styles.pickerOverlay}>
          <RideMap
            key={`picker-${picker.field}`}
            pickerCenter={picker.center}
            onCenterChange={onPickerCenter}
          />
          <View pointerEvents="none" style={styles.pickerPinWrap}>
            <View style={styles.pickerPin}>
              <Icon
                name={picker.field === 'origin' ? 'navigate' : 'flag'}
                size={22}
                color="#FFFFFF"
              />
            </View>
            <View style={styles.pickerPinTip} />
            <View style={styles.pickerPinShadow} />
          </View>
          <SafeAreaView edges={['top']} style={styles.pickerTop} pointerEvents="box-none">
            <Pressable
              onPress={closePicker}
              accessibilityRole="button"
              accessibilityLabel="Voltar sem mudar o local"
              style={styles.pickerBack}>
              <Icon name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.pickerTitle}>
              <T v="strong" numberOfLines={1}>
                {picker.field === 'origin'
                  ? 'Selecionar embarque no mapa'
                  : saveAs
                    ? 'Selecionar endereço no mapa'
                    : 'Selecionar destino no mapa'}
              </T>
              <T v="caption" numberOfLines={1}>Arraste o mapa até o pino ficar no local</T>
            </View>
          </SafeAreaView>
          <SafeAreaView edges={['bottom']} style={styles.pickerBottom}>
            <View style={styles.pickerCard}>
              <RowAddress
                loading={picker.loading}
                address={picker.address}
                center={picker.center}
              />
              <Button
                title={
                  picker.field === 'origin'
                    ? 'Confirmar embarque'
                    : saveAs
                      ? 'Confirmar endereço'
                      : 'Confirmar destino'
                }
                icon="checkmark"
                onPress={confirmPicker}
              />
              <Button title="Voltar" variant="ghost" size="md" onPress={closePicker} />
            </View>
          </SafeAreaView>
        </View>
      )}
    </SafeAreaView>
  );
}

function RowAddress({
  loading,
  address,
  center,
}: {
  loading: boolean;
  address: string;
  center: { lat: number; lng: number };
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name="location" size={22} color={colors.brand} />
      <View style={{ flex: 1 }}>
        {loading ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator color={colors.brand} />
            <T v="strong">Buscando endereço…</T>
          </View>
        ) : (
          <T v="strong" numberOfLines={2}>
            {address || 'Ponto no mapa'}
          </T>
        )}
        <T v="caption">
          {center.lat.toFixed(5)}, {center.lng.toFixed(5)}
        </T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 22, color: colors.text, flex: 1 },
  chips: { gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 16, height: 44 },
  chipTxt: { fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  boxRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  box: { flex: 1, flexDirection: 'row', borderWidth: 1.5, borderColor: colors.text, borderRadius: 18, paddingLeft: 14, paddingRight: 6 },
  rail: { alignItems: 'center', paddingVertical: 20, marginRight: 12 },
  railLine: { width: 2, height: 30, backgroundColor: colors.text },
  dotStart: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.text },
  dotStop: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.text, backgroundColor: colors.bg },
  dotEnd: { width: 12, height: 12, borderRadius: 2, backgroundColor: colors.text },
  inputLine: { height: 52, justifyContent: 'center' },
  inputDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  input: { fontFamily: fonts.medium, fontSize: 17, color: colors.muted, paddingVertical: 0 },
  plus: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  savedRow: { flexDirection: 'row', gap: 24, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12 },
  rowIcon: { width: 54, alignItems: 'center', gap: 2 },
  km: { fontSize: 12, color: colors.muted },
  rowText: { flex: 1, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 12, gap: 2 },
  // Pacote 53: botões e tela do seletor no mapa
  pickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  pickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: colors.brand,
    borderRadius: 999,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  pickerOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg },
  pickerPinWrap: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 56,
    height: 57,
    marginLeft: -28,
    marginTop: -57,
    alignItems: 'center',
  },
  pickerPin: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.brand,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  pickerPinTip: {
    width: 14,
    height: 14,
    marginTop: -8,
    backgroundColor: colors.brand,
    transform: [{ rotate: '45deg' }],
    borderRightWidth: 3,
    borderBottomWidth: 3,
    borderColor: '#FFFFFF',
  },
  pickerPinShadow: {
    position: 'absolute',
    bottom: -5,
    width: 18,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(6,16,58,0.35)',
  },
  pickerTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  pickerBack: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  pickerTitle: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    elevation: 4,
  },
  pickerBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: 12 },
  pickerCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    gap: 12,
    elevation: 6,
  },
});
