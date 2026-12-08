import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, Row, T, fonts } from './ui';
import { REPORT_KINDS, reportMeta, type ReportKind, type RoadReport } from '@/lib/road-reports';
import { supabase } from '@/lib/supabase';

/** Tela "Reportar um problema" (estilo Waze): toque num tipo e o aviso vai para o mapa. */
export function ReportSheet({
  visible,
  onClose,
  onReport,
  busy,
}: {
  visible: boolean;
  onClose: () => void;
  onReport: (kind: ReportKind) => void;
  busy: ReportKind | null;
}) {
  const [mine, setMine] = useState<RoadReport[] | null>(null);

  async function openMine() {
    const { data } = await supabase.rpc('my_road_reports');
    setMine((data as RoadReport[]) ?? []);
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdrop}>
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.handle} />
          <Row style={styles.header}>
            <Pressable onPress={mine ? () => setMine(null) : onClose} accessibilityRole="button" accessibilityLabel={mine ? 'Voltar' : 'Fechar'} style={styles.close}>
              <Icon name={mine ? 'arrow-back' : 'close'} size={24} color="#fff" />
            </Pressable>
            <T style={styles.title}>{mine ? 'Minhas contribuições' : 'Reportar um problema'}</T>
          </Row>

          {mine ? (
            <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 20 }}>
              {!mine.length && <T style={styles.muted}>Você ainda não fez nenhum aviso nos últimos 30 dias.</T>}
              {mine.map((r) => {
                const m = reportMeta(r.kind);
                return (
                  <Row key={r.id} gap={12} style={styles.mineRow}>
                    <View style={[styles.dot, { backgroundColor: m.color }]}>
                      <MaterialCommunityIcons name={m.icon} size={18} color={m.dark ? '#111' : '#fff'} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <T style={styles.mineTitle}>{m.label}</T>
                      <T style={styles.muted}>
                        {new Date(r.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        {r.confirms ? ` · ${r.confirms} confirmaç${r.confirms === 1 ? 'ão' : 'ões'}` : ''}
                        {r.active ? ' · no mapa agora' : ''}
                      </T>
                    </View>
                  </Row>
                );
              })}
            </ScrollView>
          ) : (
            <>
              <View style={styles.grid}>
                {REPORT_KINDS.map((k) => (
                  <Pressable
                    key={k.kind}
                    style={styles.cell}
                    disabled={busy != null}
                    onPress={() => onReport(k.kind)}
                    accessibilityRole="button"
                    accessibilityLabel={`Reportar ${k.label}`}>
                    <View style={[styles.circle, { backgroundColor: k.color }]}>
                      {busy === k.kind ? (
                        <ActivityIndicator color={k.dark ? '#111' : '#fff'} />
                      ) : (
                        <MaterialCommunityIcons name={k.icon} size={40} color={k.dark ? '#111' : '#fff'} />
                      )}
                    </View>
                    <T style={styles.label}>{k.label}</T>
                  </Pressable>
                ))}
              </View>
              <View style={{ flex: 1 }} />
              <Pressable onPress={openMine} accessibilityRole="button" style={styles.mineBtn}>
                <T style={styles.mineBtnTxt}>Minhas contribuições</T>
                <Icon name="chevron-forward" size={18} color="rgba(255,255,255,0.6)" />
              </Pressable>
            </>
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#2B2D31', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 10, minHeight: '86%' },
  handle: { alignSelf: 'center', width: 48, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.35)' },
  header: { gap: 16, paddingVertical: 14 },
  close: { width: 48, height: 48, borderRadius: 24, borderWidth: 3, borderColor: 'rgba(255,255,255,0.7)', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontFamily: fonts.bold, fontSize: 22 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 22, paddingTop: 12 },
  cell: { width: '33.33%', alignItems: 'center', gap: 8 },
  circle: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center' },
  label: { color: '#fff', fontFamily: fonts.semibold, fontSize: 14, textAlign: 'center', paddingHorizontal: 4 },
  mineBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 18 },
  mineBtnTxt: { color: 'rgba(255,255,255,0.85)', fontFamily: fonts.semibold, fontSize: 16 },
  mineRow: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: 12, alignItems: 'center' },
  mineTitle: { color: '#fff', fontFamily: fonts.semibold, fontSize: 15 },
  muted: { color: 'rgba(255,255,255,0.65)', fontSize: 13 },
  dot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
