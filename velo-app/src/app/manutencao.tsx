import { useCallback, useEffect, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { MenuSection, ToggleRow } from '@/components/menu-list';
import { Badge, Button, Chip, Icon, Row, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  getMaintenance,
  maintenanceStatus,
  saveMaintenance,
  scheduleMaintenanceReminders,
  type MaintKey,
  type MaintState,
  type MaintStatus,
} from '@/lib/maintenance';

const HOURS = [7, 8, 12, 18];
const dateBr = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });

/** Lembretes de manutenção: um aviso por dia (óleo, pneus, revisão…). */
export default function Manutencao() {
  const uid = useAuth().session?.user.id;
  const [state, setState] = useState<MaintState>(() => getMaintenance());
  const [items, setItems] = useState<MaintStatus[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setItems(await maintenanceStatus(uid, state));
    setLoading(false);
  }, [uid, state]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  function apply(next: MaintState) {
    setState(next);
    saveMaintenance(next);
    scheduleMaintenanceReminders(uid);
  }

  function markDone(key: MaintKey, label: string) {
    Alert.alert(label, 'Marcar como feito hoje?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Fiz hoje', onPress: () => apply({ ...state, done: { ...state.done, [key]: new Date().toISOString() } }) },
    ]);
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <View style={styles.hero}>
        <Icon name="build-outline" size={26} color={colors.brandBright} />
        <T style={styles.heroTitle}>Seu veículo em dia</T>
        <T style={styles.heroText}>
          Um aviso por dia com o que está na hora de fazer. Quando fizer, toque em &quot;Fiz hoje&quot; e o contador recomeça.
        </T>
      </View>

      <MenuSection title="Aviso diário">
        <ToggleRow
          icon="notifications-outline"
          title="Lembrete uma vez por dia"
          subtitle={state.enabled ? `Todos os dias às ${state.hour}h` : 'Desligado'}
          value={state.enabled}
          onChange={(v) => apply({ ...state, enabled: v })}
          last={!state.enabled}
        />
        {state.enabled && (
          <View style={{ padding: 14, gap: 8 }}>
            <T v="caption">Horário do aviso</T>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              {HOURS.map((h) => (
                <Chip key={h} label={`${h}h`} active={state.hour === h} onPress={() => apply({ ...state, hour: h })} />
              ))}
            </Row>
          </View>
        )}
      </MenuSection>

      <MenuSection title="Itens" footer="A quilometragem vem das corridas feitas pela VELO desde a data marcada. Corridas de outros apps não entram.">
        {items.map((it, i) => (
          <View key={it.key} style={[styles.item, i > 0 && styles.sep]}>
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Row gap={8} style={{ flexWrap: 'wrap' }}>
                  <T style={styles.itemTitle}>{it.label}</T>
                  <Badge
                    label={it.level === 0 ? 'Em dia' : it.level === 1 ? 'Chegando' : it.lastDate ? 'Na hora' : 'Sem registro'}
                    tone={it.level === 0 ? 'brand' : it.level === 1 ? 'warning' : 'danger'}
                  />
                </Row>
                <T v="caption">
                  {it.lastDate
                    ? `Último: ${dateBr(it.lastDate)} · há ${it.daysSince} dia${it.daysSince === 1 ? '' : 's'}${it.kmSince != null ? ` · ${Math.round(it.kmSince)} km` : ''}`
                    : 'Ainda não marcado'}
                </T>
                <T v="caption" style={{ fontSize: 12 }}>
                  A cada {it.everyKm ? `${it.everyKm.toLocaleString('pt-BR')} km ou ` : ''}
                  {it.everyDays >= 30 ? `${Math.round(it.everyDays / 30)} meses` : `${it.everyDays} dias`}
                </T>
              </View>
              <Button title="Fiz hoje" size="md" variant="secondary" onPress={() => markDone(it.key, it.label)} />
            </Row>
          </View>
        ))}
      </MenuSection>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.navy, borderRadius: radius.lg, padding: 18, gap: 8 },
  heroTitle: { fontFamily: fonts.display, fontSize: 19, color: '#FFFFFF' },
  heroText: { fontSize: 14, lineHeight: 20, color: colors.darkText },
  item: { padding: 14, backgroundColor: colors.bg },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  itemTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
});
