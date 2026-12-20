import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Button, Icon, Input, Row, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { DOCS, docStatusInfo, type DocType, type DriverSummary } from '@/lib/driver-summary';
import { errorMessage, supabase } from '@/lib/supabase';

const BUCKET = 'driver-docs';

/** Caminho no Storage: sempre dentro da pasta do próprio motorista. */
function docPath(uid: string, type: DocType, ext: string) {
  return `${uid}/${type}-${Date.now()}.${ext}`;
}

/** dd/mm/aaaa → aaaa-mm-dd (ou null se inválida/no passado). */
function parseDate(txt: string): string | null {
  const m = txt.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(iso + 'T12:00:00');
  return Number.isNaN(d.getTime()) ? null : iso;
}

/** Documentos do motorista: o que falta, o que está em análise e o que venceu. */
export default function Documentos() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [s, setS] = useState<DriverSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState<DocType | null>(null);
  // documento com validade: pergunta a data antes de enviar
  const [ask, setAsk] = useState<{ type: DocType; asset: ImagePicker.ImagePickerAsset } | null>(null);
  const [expiry, setExpiry] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('my_driver_summary');
    setLoading(false);
    if (error) return Alert.alert('Documentos', 'O envio de documentos não está disponível agora. Confira a internet e tente de novo; se continuar, fale com a VELO.');
    setS(data as DriverSummary);
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function pick(type: DocType, fromCamera: boolean) {
    if (type === 'selfie') fromCamera = true; // selfie/facial: só câmera, sem galeria
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permissão negada', fromCamera ? 'Libere a câmera para fotografar o documento.' : 'Libere as fotos para escolher o documento.');
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: type === 'selfie',
      aspect: type === 'selfie' ? [1, 1] : undefined,
      cameraType: type === 'selfie' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
    };
    const r = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled || !r.assets?.[0]) return;
    const meta = DOCS.find((d) => d.type === type)!;
    if (meta.expires) {
      setExpiry('');
      setAsk({ type, asset: r.assets[0] });
    } else {
      upload(type, r.assets[0], null);
    }
  }

  function confirmExpiry() {
    if (!ask) return;
    const iso = parseDate(expiry);
    if (!iso) return Alert.alert('Data inválida', 'Use o formato dd/mm/aaaa. Ex.: 15/08/2028');
    const a = ask;
    setAsk(null);
    upload(a.type, a.asset, iso);
  }

  // digita 15082028 e vira 15/08/2028
  const maskDate = (t: string) => {
    const d = t.replace(/\D/g, '').slice(0, 8);
    return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
  };

  async function upload(type: DocType, asset: ImagePicker.ImagePickerAsset, expires: string | null) {
    if (!uid) return;
    setSending(type);
    try {
      const ext = (asset.mimeType ?? 'image/jpeg').includes('png') ? 'png' : 'jpg';
      const path = docPath(uid, type, ext);
      const body = await (await fetch(asset.uri)).arrayBuffer();
      const up = await supabase.storage.from(BUCKET).upload(path, body, {
        contentType: asset.mimeType ?? 'image/jpeg',
        upsert: false,
      });
      if (up.error) throw up.error;
      const { error } = await supabase.rpc('submit_document', { p_doc_type: type, p_file_path: path, p_expires_at: expires });
      if (error) throw error;
      Alert.alert('Documento enviado', 'A equipe VELO vai analisar em até 1 dia útil.');
      load();
    } catch (e) {
      Alert.alert('Não foi possível enviar', errorMessage(e));
    } finally {
      setSending(null);
    }
  }

  function choose(type: DocType) {
    // Selfie/foto de perfil: SÓ câmera frontal, nunca galeria (evita foto
    // de outra pessoa ou foto antiga). Documentos (CNH/CRLV) podem galeria.
    if (type === 'selfie') {
      Alert.alert(
        'Selfie de identificação',
        'Tire a foto agora, com a câmera da frente. Óculos pode. Não pode balaclava nem rosto coberto, e tem que ser você. Ela serve para a equipe VELO conferir sua identidade com a CNH.',
        [
          { text: 'Tirar foto agora', onPress: () => pick(type, true) },
          { text: 'Cancelar', style: 'cancel' },
        ],
      );
      return;
    }
    Alert.alert('Enviar documento', 'Como você quer enviar?', [
      { text: 'Tirar foto', onPress: () => pick(type, true) },
      { text: 'Escolher da galeria', onPress: () => pick(type, false) },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  }

  // Pacote 62 (B10): o progresso conta só os obrigatórios (os que o servidor exige)
  const requiredDocs = DOCS.filter((d) => !d.optional);
  const done = requiredDocs.filter((d) => s?.documents?.[d.type]?.status === 'approved').length;

  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <View style={styles.progress}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T v="strong">
            {done} de {requiredDocs.length} obrigatórios aprovados
          </T>
          <T v="caption">Fotos guardadas com segurança</T>
        </Row>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${(done / requiredDocs.length) * 100}%` }]} />
        </View>
      </View>

      {DOCS.map((d) => {
        const doc = s?.documents?.[d.type];
        const st = doc?.status ?? 'missing';
        const info = docStatusInfo[st];
        const action = st === 'missing' ? 'Enviar' : st === 'approved' ? 'Atualizar' : st === 'pending' ? 'Reenviar' : 'Enviar de novo';
        return (
          <View key={d.type} style={[styles.card, (st === 'rejected' || st === 'expired') && { borderColor: colors.danger }]}>
            <Row gap={12} style={{ alignItems: 'flex-start' }}>
              <View style={styles.icon}>
                <Icon name={d.icon} size={22} color={colors.text} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <T v="strong" style={{ flexShrink: 1 }}>
                    {d.title}
                    {d.optional ? <T v="caption" style={{ fontSize: 12 }}> · opcional</T> : null}
                  </T>
                  <Badge label={st === 'missing' && d.optional ? 'Opcional' : info.label} tone={st === 'missing' && d.optional ? 'neutral' : info.tone} />
                </Row>
                <T v="caption" style={{ fontSize: 13 }}>
                  {d.hint}
                </T>
                {doc?.note && (st === 'rejected' || st === 'expired') && (
                  <T style={{ color: colors.danger, fontFamily: fonts.semibold, fontSize: 13 }}>Motivo: {doc.note}</T>
                )}
                {doc?.expires_at && (
                  <T v="caption" style={{ fontSize: 12 }}>
                    Vence em {new Date(doc.expires_at + 'T12:00:00').toLocaleDateString('pt-BR')}
                  </T>
                )}
              </View>
            </Row>
            <Pressable
              onPress={() => choose(d.type)}
              disabled={sending != null}
              accessibilityRole="button"
              accessibilityLabel={`${action} ${d.title}`}
              style={({ pressed }) => [styles.btn, st === 'approved' && styles.btnLight, pressed && { opacity: 0.8 }]}>
              {sending === d.type ? (
                <ActivityIndicator color={st === 'approved' ? colors.text : '#FFFFFF'} />
              ) : (
                <>
                  <Icon name="camera-outline" size={18} color={st === 'approved' ? colors.text : '#FFFFFF'} />
                  <T style={{ color: st === 'approved' ? colors.text : '#FFFFFF', fontFamily: fonts.semibold }}>{action}</T>
                </>
              )}
            </Pressable>
          </View>
        );
      })}

      <Modal visible={ask != null} transparent animationType="fade" onRequestClose={() => setAsk(null)}>
        <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
          <View style={styles.modal}>
            <T v="h2">Validade do documento</T>
            <T v="caption">Está escrita no documento. Avisamos você antes de vencer.</T>
            <Input
              label="Vence em"
              value={expiry}
              onChangeText={(t) => setExpiry(maskDate(t))}
              keyboardType="number-pad"
              placeholder="dd/mm/aaaa"
              maxLength={10}
              autoFocus
            />
            <Row gap={10}>
              <Button title="Cancelar" variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setAsk(null)} />
              <Button title="Enviar" size="md" style={{ flex: 1 }} onPress={confirmExpiry} />
            </Row>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <T v="caption" style={{ fontSize: 12, textAlign: 'center' }}>
        Só você e a equipe VELO veem estes arquivos. Nunca pedimos senha ou foto de cartão.
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  progress: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surface2, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.brandBright },
  card: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 12 },
  icon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: colors.ink,
  },
  btnLight: { backgroundColor: colors.surface2 },
  backdrop: { flex: 1, backgroundColor: 'rgba(17,20,24,0.45)', justifyContent: 'center', padding: 24 },
  modal: { backgroundColor: colors.bg, borderRadius: radius.lg, padding: 20, gap: 14 },
});
