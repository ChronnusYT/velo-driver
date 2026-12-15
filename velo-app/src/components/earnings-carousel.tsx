import { GIROBACK_VISIVEL } from '@/lib/features';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { T, colors, fonts } from './ui';
import { money } from '@/lib/format';
import { useSettings, type EarningsCard } from '@/lib/settings';

export interface EarningsData {
  count: number;
  net: number;
  giroback: number;
  weekNet: number;
  weekCount: number;
  weekGiro: number;
  rating: number;
  ratingCount: number;
}

const W = 190;
const GAP = 8;

/**
 * Painel de ganhos no topo da tela do motorista. Arrasta para o lado para ver outros
 * números; toque abre os ganhos; segurar abre a personalização (quais cartões aparecem).
 */
export function EarningsCarousel({ data }: { data: EarningsData }) {
  const { earningsCards } = useSettings();
  const visible = earningsCards.filter((k) => GIROBACK_VISIVEL || k !== 'giro');
  const cards = visible.length ? visible : (['today'] as EarningsCard[]);
  const [page, setPage] = useState(0);

  const content = (k: EarningsCard): { big: string; small: string; label: string } => {
    switch (k) {
      case 'today':
        return {
          big: money(data.net),
          small: `hoje · ${data.count} corrida${data.count === 1 ? '' : 's'}`,
          label: `Ganhos de hoje ${money(data.net)}, ${data.count} corridas`,
        };
      case 'week':
        return {
          big: money(data.weekNet),
          small: `semana · ${data.weekCount} corrida${data.weekCount === 1 ? '' : 's'}`,
          label: `Ganhos da semana ${money(data.weekNet)}, ${data.weekCount} corridas`,
        };
      case 'avg': {
        const avg = data.count ? Math.round(data.net / data.count) : 0;
        return { big: data.count ? money(avg) : '—', small: 'média por corrida hoje', label: `Média por corrida hoje ${money(avg)}` };
      }
      case 'rating':
        return {
          big: data.ratingCount ? `★ ${data.rating.toFixed(2).replace('.', ',')}` : '★ —',
          small: data.ratingCount ? `${data.ratingCount} avaliaç${data.ratingCount === 1 ? 'ão' : 'ões'}` : 'sem avaliações ainda',
          label: `Sua nota ${data.ratingCount ? data.rating.toFixed(2) : 'sem avaliações'}`,
        };
      case 'giro':
        return { big: money(data.weekGiro), small: 'Giro-Back da semana', label: `Giro-Back da semana ${money(data.weekGiro)}` };
    }
  };

  return (
    <View style={{ width: W, alignItems: 'center' }} pointerEvents="box-none">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={W + GAP}
        decelerationRate="fast"
        style={{ width: W }}
        contentContainerStyle={{ gap: GAP }}
        onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / (W + GAP)))}>
        {cards.map((k) => {
          const c = content(k);
          return (
            <Pressable
              key={k}
              style={styles.card}
              onPress={() => router.push('/ganhos')}
              onLongPress={() => router.push('/config')}
              accessibilityRole="button"
              accessibilityLabel={`${c.label}. Toque para abrir ganhos, segure para personalizar`}>
              <T style={styles.big} numberOfLines={1}>
                {c.big}
              </T>
              <T v="caption" style={styles.small} numberOfLines={1}>
                {c.small}
              </T>
            </Pressable>
          );
        })}
      </ScrollView>
      {cards.length > 1 && (
        <View style={styles.dots} accessibilityElementsHidden>
          {cards.map((k, i) => (
            <View key={k} style={[styles.dot, i === page && styles.dotOn]} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: W,
    backgroundColor: colors.ink,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8,
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  big: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24, color: '#FFFFFF' },
  small: { fontSize: 11, color: 'rgba(255,255,255,0.75)' },
  dots: { flexDirection: 'row', gap: 5, marginTop: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(17,20,24,0.25)' },
  dotOn: { backgroundColor: colors.ink, width: 14 },
});
