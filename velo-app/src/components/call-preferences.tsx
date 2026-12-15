import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { Button, Icon, Row, T, colors, fonts, radius } from './ui';
import { searchPlaces } from '@/lib/geo';
import { errorMessage, supabase } from '@/lib/supabase';
import type { Place } from '@/lib/types';

interface Prefs {
  allowed: { code: string; name: string }[];
  categories: string[];
  accept_cash: boolean;
  /** Velo 39: tem maquininha de cartão */
  accept_card?: boolean;
  destination: { lat: number; lng: number; address: string; until: string } | null;
  dest_left_today: number;
  dest_daily_limit: number;
}
const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/**
 * Preferências de chamadas: quais tipos de corrida receber, se aceita dinheiro e
 * "Definir meu destino" (só chamadas no caminho, por 2 horas, até 2 vezes por dia).
 *
 * Conteúdo único, usado em dois lugares: na tela própria /preferencias-chamadas
 * e dentro de Configuração › Chamadas. Com `embedded`, rende sem ScrollView
 * próprio (usa o scroll da tela que o hospeda) e sem o fundo de cartão interno,
 * para não ficar um cartão dentro do outro.
 */
export function CallPreferences({ embedded = false }: { embedded?: boolean }) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_ride_prefs');
    if (error) return setMissing(true);
    setPrefs(data as Prefs);
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function save(categories: string[], acceptCash: boolean, acceptCard = prefs?.accept_card ?? false) {
    if (!categories.length) return Alert.alert('Atenção', 'Deixe pelo menos um tipo de corrida ligado.');
    setSaving(true);
    let { error } = await supabase.rpc('set_ride_prefs_v2', { p_categories: categories, p_accept_cash: acceptCash, p_accept_card: acceptCard });
    // sem o SQL Velo 39 ainda: salva como antes (sem a maquininha)
    if (error && /set_ride_prefs_v2|PGRST202/i.test(error.message)) {
      ({ error } = await supabase.rpc('set_ride_prefs', { p_categories: categories, p_accept_cash: acceptCash }));
    }
    setSaving(false);
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    load();
  }

  function onSearch(text: string) {
    setQ(text);
    if (timer.current) clearTimeout(timer.current);
    if (text.trim().length < 3) return setResults([]);
    timer.current = setTimeout(async () => {
      setSearching(true);
      try {
        setResults(await searchPlaces(text.trim()));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 450);
  }

  async function setDestination(p: Place) {
    setSaving(true);
    const { error } = await supabase.rpc('set_driver_destination', { p_lat: p.lat, p_lng: p.lng, p_address: p.address });
    setSaving(false);
    if (error) return Alert.alert('Não foi possível ativar', errorMessage(error));
    setQ('');
    setResults([]);
    load();
  }

  async function clearDestination() {
    setSaving(true);
    await supabase.rpc('clear_driver_destination');
    setSaving(false);
    load();
  }

  if (missing) {
    return (
      <View style={embedded ? styles.centerEmbedded : styles.center}>
        <T v="caption" style={{ textAlign: 'center' }}>Preferências indisponíveis no momento. Tente de novo mais tarde.</T>
      </View>
    );
  }
  if (!prefs) {
    return (
      <View style={embedded ? styles.centerEmbedded : styles.center}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const box = embedded ? [styles.box, styles.boxEmbedded] : styles.box;

  const body = (
    <>
      <T v="strong">Tipos de corrida</T>
      <View style={box}>
        {prefs.allowed.map((c, i) => {
          const on = prefs.categories.includes(c.code);
          return (
            <Row key={c.code} style={[styles.row, i < prefs.allowed.length - 1 && styles.sep]}>
              <T style={{ flex: 1, fontFamily: fonts.medium }}>{c.name}</T>
              <Switch
                value={on}
                disabled={saving}
                onValueChange={(v) =>
                  save(v ? [...prefs.categories, c.code] : prefs.categories.filter((x) => x !== c.code), prefs.accept_cash)
                }
                accessibilityLabel={`Receber chamadas ${c.name}`}
              />
            </Row>
          );
        })}
      </View>
      <T v="caption" style={{ marginTop: -6 }}>
        Só aparecem os tipos liberados para o seu veículo.
      </T>

      <T v="strong">Pagamento</T>
      <View style={box}>
        <Row style={styles.row}>
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: fonts.medium }}>Aceitar corridas em dinheiro</T>
            <T v="caption" style={{ fontSize: 12 }}>Desligado: você não recebe chamadas pagas em dinheiro.</T>
          </View>
          <Switch
            value={prefs.accept_cash}
            disabled={saving}
            onValueChange={(v) => save(prefs.categories, v)}
            accessibilityLabel="Aceitar corridas em dinheiro"
          />
        </Row>
        {prefs.accept_card !== undefined && (
          <Row style={[styles.row, { borderTopWidth: 1, borderTopColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fonts.medium }}>Tenho maquininha de cartão</T>
              <T v="caption" style={{ fontSize: 12 }}>Ligado: você recebe também corridas pagas no cartão (crédito ou débito).</T>
            </View>
            <Switch
              value={!!prefs.accept_card}
              disabled={saving}
              onValueChange={(v) => save(prefs.categories, prefs.accept_cash, v)}
              accessibilityLabel="Tenho maquininha de cartão"
            />
          </Row>
        )}
      </View>

      <T v="strong">Definir meu destino</T>
      {prefs.destination ? (
        <View style={[box, { padding: 14, gap: 10 }]}>
          <Row gap={10}>
            <Icon name="flag" size={20} color={colors.brand} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fonts.semibold }} numberOfLines={2}>{prefs.destination.address || 'Destino escolhido'}</T>
              <T v="caption" style={{ fontSize: 12 }}>Ativo até {hour(prefs.destination.until)} · só chamadas no caminho</T>
            </View>
          </Row>
          <Button title="Desligar destino" variant="secondary" size="md" onPress={clearDestination} loading={saving} />
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <T v="caption">
            Indo para casa ou para outro lugar? Escolha o endereço e você só recebe chamadas que te levam para perto dele, por 2 horas.
            {` Restam ${prefs.dest_left_today} de ${prefs.dest_daily_limit} hoje.`}
          </T>
          <TextInput
            value={q}
            onChangeText={onSearch}
            editable={prefs.dest_left_today > 0}
            placeholder={prefs.dest_left_today > 0 ? 'Digite o endereço do destino' : 'Limite de hoje atingido'}
            placeholderTextColor="#8A93A0"
            style={styles.input}
            accessibilityLabel="Endereço do destino"
          />
          {searching && <ActivityIndicator color={colors.brand} />}
          {results.map((p, i) => (
            <Pressable key={`${p.lat},${p.lng},${i}`} onPress={() => setDestination(p)} style={styles.result} accessibilityRole="button">
              <Icon name="location-outline" size={18} color={colors.muted} />
              <T style={{ flex: 1 }} numberOfLines={2}>{p.address}</T>
            </Pressable>
          ))}
        </View>
      )}
    </>
  );

  if (embedded) {
    return <View style={{ gap: 14, paddingVertical: 12 }}>{body}</View>;
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      {body}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg },
  centerEmbedded: { alignItems: 'center', justifyContent: 'center', paddingVertical: 32, paddingHorizontal: 16 },
  box: { borderRadius: radius.lg, backgroundColor: colors.surface },
  // embutido: sem cartão interno — o cartão é o grupo que hospeda o conteúdo
  boxEmbedded: { backgroundColor: 'transparent', borderRadius: 0 },
  row: { alignItems: 'center', paddingHorizontal: 14, minHeight: 56, gap: 10 },
  sep: { borderBottomWidth: 1, borderBottomColor: colors.border },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.text,
  },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
});
