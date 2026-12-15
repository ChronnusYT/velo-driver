import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MenuSection } from '@/components/menu-list';
import { Button, Icon, Input, Row, Segmented, T, colors, fonts, radius } from '@/components/ui';
import { searchPlaces } from '@/lib/geo';
import { shortAddress } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import type { Place } from '@/lib/types';

/**
 * Áreas onde o motorista não quer corridas (Pacote 42 / Velo 40).
 * Busca um bairro ou endereço, escolhe o tamanho e salva. Chamadas com
 * embarque ou destino dentro da área não aparecem nem tocam o aviso.
 */
type Area = { id: string; name: string; lat: number; lng: number; radius_m: number };

const SIZES = [500, 1000, 2000, 5000];
const sizeLabel = (m: number) => (m < 1000 ? `${m} m` : `${m / 1000} km`);

export default function AreasBloqueadas() {
  const [areas, setAreas] = useState<Area[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Place | null>(null);
  const [size, setSize] = useState(1000);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_blocked_areas');
    if (error) {
      // sem o SQL Velo 40 a função não existe
      setMissing(/my_blocked_areas|PGRST202/i.test(error.message));
      setAreas([]);
      return;
    }
    setAreas((data ?? []) as Area[]);
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  function onType(v: string) {
    setQ(v);
    setPicked(null);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 3) return setResults([]);
    timer.current = setTimeout(async () => {
      setSearching(true);
      try {
        setResults(await searchPlaces(v));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 450);
  }

  async function save() {
    if (!picked) return;
    setBusy(true);
    const { error } = await supabase.rpc('add_blocked_area', {
      p_name: shortAddress(picked.address),
      p_lat: picked.lat,
      p_lng: picked.lng,
      p_radius_m: size,
    });
    setBusy(false);
    if (error) return Alert.alert('Não foi possível salvar', errorMessage(error));
    setQ('');
    setResults([]);
    setPicked(null);
    load();
  }

  function remove(a: Area) {
    Alert.alert('Voltar a receber corridas aqui?', a.name, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover área',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('remove_blocked_area', { p_id: a.id });
          if (error) return Alert.alert('Não foi possível remover', errorMessage(error));
          load();
        },
      },
    ]);
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <T v="caption" style={{ fontSize: 13 }}>
          Chamadas com embarque ou destino dentro destas áreas não aparecem para você nem tocam o aviso. Vale para todas as categorias.
        </T>

        {missing && (
          <Row gap={8} style={styles.warn}>
            <Icon name="warning-outline" size={18} color={colors.warning} />
            <T v="caption" style={{ flex: 1, color: colors.text }}>
              Esta função ainda não foi ativada no servidor. A equipe VELO precisa concluir a configuração.
            </T>
          </Row>
        )}

        <MenuSection title="Adicionar área">
          <View style={{ padding: 14, gap: 12 }}>
            <Input icon="search" placeholder="Bairro, rua ou ponto de referência" value={q} onChangeText={onType} autoCorrect={false} />
            {searching && <ActivityIndicator color={colors.brand} />}
            {!picked &&
              results.slice(0, 5).map((r) => (
                <Pressable
                  key={`${r.lat},${r.lng}`}
                  onPress={() => {
                    setPicked(r);
                    setQ(shortAddress(r.address));
                    setResults([]);
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.result, pressed && { backgroundColor: colors.surface }]}>
                  <Icon name="location-outline" size={18} color={colors.muted} />
                  <T numberOfLines={2} style={{ flex: 1, fontSize: 14 }}>
                    {r.address}
                  </T>
                </Pressable>
              ))}
            {picked && (
              <>
                <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>Tamanho da área ao redor</T>
                <Segmented
                  value={String(size)}
                  onChange={(k) => setSize(Number(k))}
                  options={SIZES.map((m) => ({ key: String(m), label: sizeLabel(m) }))}
                />
                <Button title="Não quero corridas aqui" icon="ban-outline" onPress={save} loading={busy} />
              </>
            )}
          </View>
        </MenuSection>

        <MenuSection title={`Suas áreas${areas?.length ? ` (${areas.length} de 20)` : ''}`}>
          {areas == null ? (
            <ActivityIndicator color={colors.brand} style={{ padding: 16 }} />
          ) : areas.length === 0 ? (
            <T v="caption" style={{ padding: 16, textAlign: 'center' }}>
              Nenhuma área bloqueada. Você recebe chamadas de toda a região.
            </T>
          ) : (
            areas.map((a, i) => (
              <Row key={a.id} gap={12} style={[styles.area, i > 0 && styles.sep]}>
                <View style={styles.areaIcon}>
                  <Icon name="ban-outline" size={18} color={colors.danger} />
                </View>
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fonts.semibold, fontSize: 14.5 }} numberOfLines={1}>
                    {a.name}
                  </T>
                  <T v="caption" style={{ fontSize: 12 }}>
                    Raio de {sizeLabel(a.radius_m)}
                  </T>
                </View>
                <Pressable onPress={() => remove(a)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remover ${a.name}`}>
                  <Icon name="trash-outline" size={20} color={colors.muted} />
                </Pressable>
              </Row>
            ))
          )}
        </MenuSection>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  warn: { backgroundColor: colors.bg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.warning, padding: 12 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderRadius: radius.sm },
  area: { paddingHorizontal: 14, paddingVertical: 12, alignItems: 'center' },
  areaIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.dangerBg, alignItems: 'center', justifyContent: 'center' },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
});
