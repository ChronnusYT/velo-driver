import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, T, colors, fonts, radius } from './ui';
import type { MapType } from '@/lib/settings';

/**
 * Escolha do estilo do mapa (Pacote 40): cada opção mostra uma miniatura
 * desenhada com as cores reais do estilo (ruas, parque, rio e rota), em vez
 * de um quadradinho com ícone. Usado na Configuração do motorista e do passageiro.
 */

type Palette = { bg: string; road: string; main: string; park: string; water: string; route: string };

const PALETTE: Record<Exclude<MapType, 'auto'>, Palette> = {
  velo: { bg: '#F1F2EE', road: '#FFFFFF', main: '#E3E5E8', park: '#DDE9D8', water: '#CADCE6', route: '#17D386' },
  noite: { bg: '#45516E', road: '#5E6B8A', main: '#76839F', park: '#3F5B5E', water: '#323F5E', route: '#17D386' },
  padrao: { bg: '#F7F3EA', road: '#FFFFFF', main: '#F6CF6F', park: '#C8E6B0', water: '#A6D2F1', route: '#0B2B9C' },
};

const OPTIONS: { key: MapType; label: string; hint: string }[] = [
  { key: 'auto', label: 'Automático', hint: 'Claro de dia, noturno das 18h às 6h' },
  { key: 'velo', label: 'Claro', hint: 'Limpo, destaca a rota' },
  { key: 'noite', label: 'Noturno', hint: 'Azulado, cansa menos a vista' },
  { key: 'padrao', label: 'Colorido', hint: 'Com lojas e pontos' },
];

function Mini({ p }: { p: Palette }) {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: p.bg }]}>
      <View style={[styles.water, { backgroundColor: p.water }]} />
      <View style={[styles.park, { backgroundColor: p.park }]} />
      <View style={[styles.roadH, { backgroundColor: p.road, top: '30%' }]} />
      <View style={[styles.roadH, { backgroundColor: p.main, top: '68%', height: 6 }]} />
      <View style={[styles.roadV, { backgroundColor: p.road, left: '28%' }]} />
      <View style={[styles.roadV, { backgroundColor: p.road, left: '70%' }]} />
      {/* rota: dois trechos em L com ponto de partida e chegada */}
      <View style={[styles.routeH, { backgroundColor: p.route }]} />
      <View style={[styles.routeV, { backgroundColor: p.route }]} />
      <View style={[styles.pinA, { borderColor: p.route }]} />
      <View style={[styles.pinB, { backgroundColor: p.route }]} />
    </View>
  );
}

function Preview({ type }: { type: MapType }) {
  if (type !== 'auto') return <Mini p={PALETTE[type]} />;
  // automático: metade dia, metade noite
  return (
    <>
      <Mini p={PALETTE.velo} />
      <View style={styles.nightHalf}>
        <View style={{ width: '200%', height: '100%' }}>
          <Mini p={PALETTE.noite} />
        </View>
      </View>
      <View style={styles.autoBadge}>
        <Icon name="contrast-outline" size={14} color="#FFFFFF" />
      </View>
    </>
  );
}

export function MapStylePicker({ value, onChange }: { value: MapType; onChange: (k: MapType) => void }) {
  return (
    <View style={styles.grid} accessibilityRole="radiogroup">
      {OPTIONS.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`Mapa ${o.label}. ${o.hint}`}
            style={({ pressed }) => [styles.card, on && styles.cardOn, pressed && { opacity: 0.85 }]}>
            <View style={styles.preview}>
              <Preview type={o.key} />
              {on && (
                <View style={styles.check}>
                  <Icon name="checkmark" size={14} color={colors.ctaText} />
                </View>
              )}
            </View>
            <View style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 1 }}>
              <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>{o.label}</T>
              <T v="caption" style={{ fontSize: 11, lineHeight: 14 }} numberOfLines={2}>
                {o.hint}
              </T>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 12 },
  card: { flexBasis: '46%', flexGrow: 1, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, overflow: 'hidden', backgroundColor: colors.bg },
  cardOn: { borderColor: colors.cta, borderWidth: 2 },
  preview: { height: 74, overflow: 'hidden' },
  water: { position: 'absolute', right: -10, top: -14, width: 70, height: 46, borderRadius: 30, transform: [{ rotate: '-18deg' }] },
  park: { position: 'absolute', left: 8, bottom: 6, width: 30, height: 14, borderRadius: 4 },
  roadH: { position: 'absolute', left: 0, right: 0, height: 4 },
  roadV: { position: 'absolute', top: 0, bottom: 0, width: 4 },
  routeH: { position: 'absolute', left: '28%', width: '42%', top: '30%', height: 3, marginTop: 0.5 },
  routeV: { position: 'absolute', left: '70%', top: '30%', height: '38%', width: 3, marginLeft: 0.5 },
  pinA: { position: 'absolute', left: '28%', top: '30%', width: 10, height: 10, borderRadius: 5, borderWidth: 2.5, backgroundColor: '#FFFFFF', marginLeft: -3, marginTop: -3 },
  pinB: { position: 'absolute', left: '70%', top: '68%', width: 10, height: 10, borderRadius: 3, marginLeft: -3, marginTop: -3 },
  nightHalf: { position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%', overflow: 'hidden', flexDirection: 'row-reverse' },
  autoBadge: { position: 'absolute', left: 6, top: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(6,16,58,0.7)', alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', right: 6, top: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.cta, alignItems: 'center', justifyContent: 'center' },
});
