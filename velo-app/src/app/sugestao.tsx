import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Badge, Button, Chip, Icon, T, colors, fonts, radius } from '@/components/ui';
import { PACOTE, VERSAO } from '@/lib/app-version';
import { useAuth } from '@/lib/auth';
import { errorMessage, supabase } from '@/lib/supabase';

type Category = 'mapa' | 'botoes' | 'pagamento' | 'corrida' | 'cadastro' | 'outro';
type Status = 'nova' | 'em_analise' | 'aprovada' | 'recusada' | 'lancada';

interface MySuggestion {
  id: string;
  category: Category;
  body: string;
  status: Status;
  admin_note: string | null;
  created_at: string;
}

const CATEGORIES: { key: Category; label: string }[] = [
  { key: 'mapa', label: 'Mapa' },
  { key: 'botoes', label: 'Botões e telas' },
  { key: 'corrida', label: 'Corrida' },
  { key: 'pagamento', label: 'Pagamento' },
  { key: 'cadastro', label: 'Cadastro e conta' },
  { key: 'outro', label: 'Outro' },
];
const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])) as Record<Category, string>;
const STATUS: Record<Status, { label: string; tone: 'neutral' | 'info' | 'brand' | 'danger' | 'cta' }> = {
  nova: { label: 'Recebida', tone: 'neutral' },
  em_analise: { label: 'Em análise', tone: 'info' },
  aprovada: { label: 'Aprovada', tone: 'brand' },
  recusada: { label: 'Não será feita agora', tone: 'danger' },
  lancada: { label: 'Já está no app', tone: 'cta' },
};
const date = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

/**
 * Sugerir melhoria (motorista e passageiro). A sugestão cai no painel, a equipe
 * analisa por semana, e quem sugeriu recebe aviso quando ela é aprovada ou lançada.
 */
export default function Sugestao() {
  const { session, profile } = useAuth();
  const [category, setCategory] = useState<Category | null>(null);
  const [body, setBody] = useState('');
  const [image, setImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [sending, setSending] = useState(false);
  const [mine, setMine] = useState<MySuggestion[]>([]);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('my_suggestions');
    setMine((data as MySuggestion[] | null) ?? []);
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function pickImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permissão', 'Libere o acesso às fotos para anexar um print.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
    if (!r.canceled && r.assets?.[0]) setImage(r.assets[0]);
  }

  async function send() {
    const uid = session?.user.id;
    if (!uid || !category) return;
    setSending(true);
    try {
      let path: string | null = null;
      if (image) {
        path = `${uid}/sugestao-${Date.now()}.jpg`;
        const bytes = await (await fetch(image.uri)).arrayBuffer();
        const up = await supabase.storage
          .from('suggestions')
          .upload(path, bytes, { contentType: image.mimeType ?? 'image/jpeg', upsert: false });
        if (up.error) path = null; // sem o print, a sugestão vai do mesmo jeito
      }
      const { error } = await supabase.rpc('suggest_improvement', {
        p_category: category,
        p_body: body.trim(),
        p_screenshot_path: path,
        p_app_version: `${VERSAO} · ${PACOTE}`,
      });
      if (error) throw error;
      setCategory(null);
      setBody('');
      setImage(null);
      load();
      Alert.alert('Obrigado!', 'Sua sugestão chegou para a equipe VELO. Toda semana analisamos as ideias e você recebe um aviso se a sua for aprovada.');
    } catch (e) {
      Alert.alert('Não foi possível enviar', errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  const canSend = !!category && body.trim().length >= 5 && !sending;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <Icon name="bulb-outline" size={26} color={colors.brand} />
          </View>
          <T v="strong">Ajude a melhorar a VELO</T>
          <T v="caption" style={{ textAlign: 'center' }}>
            {profile?.role === 'driver'
              ? 'Você usa o app o dia todo: conte o que deixaria seu trabalho mais fácil.'
              : 'Conte o que deixaria suas viagens melhores.'}{' '}
            Toda semana a equipe lê todas as sugestões.
          </T>
        </View>

        <T v="strong">Sobre o que é?</T>
        <View style={styles.chips}>
          {CATEGORIES.map((c) => (
            <Chip key={c.key} label={c.label} active={category === c.key} onPress={() => setCategory(c.key)} />
          ))}
        </View>

        <T v="strong">Sua ideia</T>
        <TextInput
          value={body}
          onChangeText={setBody}
          placeholder="Ex.: mostrar o trânsito no mapa durante a corrida"
          placeholderTextColor={colors.muted}
          style={styles.input}
          multiline
          maxLength={1000}
          textAlignVertical="top"
          accessibilityLabel="Descreva sua sugestão"
        />
        <T v="caption" style={{ alignSelf: 'flex-end', fontSize: 12 }}>{body.length}/1000</T>

        {image ? (
          <View style={styles.imageRow}>
            <Image source={{ uri: image.uri }} style={styles.thumb} accessibilityLabel="Print anexado" />
            <T style={{ flex: 1, fontFamily: fonts.medium }}>Print anexado</T>
            <Pressable onPress={() => setImage(null)} accessibilityRole="button" accessibilityLabel="Remover print" hitSlop={10}>
              <Icon name="close-circle" size={24} color={colors.muted} />
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={pickImage} style={styles.attach} accessibilityRole="button">
            <Icon name="image-outline" size={20} color={colors.text} />
            <T style={{ fontFamily: fonts.semibold }}>Anexar print (opcional)</T>
          </Pressable>
        )}

        <Button title="Enviar sugestão" icon="send" onPress={send} disabled={!canSend} loading={sending} />

        {mine.length > 0 && (
          <View style={{ gap: 10, marginTop: 10 }}>
            <T v="strong">Suas sugestões</T>
            {mine.map((s) => (
              <View key={s.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <T v="caption" style={{ fontSize: 12 }}>
                    {CAT_LABEL[s.category] ?? s.category} · {date(s.created_at)}
                  </T>
                  <Badge label={STATUS[s.status]?.label ?? s.status} tone={STATUS[s.status]?.tone ?? 'neutral'} />
                </View>
                <T style={{ fontSize: 15, lineHeight: 20 }}>{s.body}</T>
                {s.admin_note && (
                  <View style={styles.note}>
                    <Icon name="chatbubble-ellipses-outline" size={16} color={colors.brand} />
                    <T style={{ flex: 1, fontSize: 14, color: colors.text }}>{s.admin_note}</T>
                  </View>
                )}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 8, padding: 16, borderRadius: radius.lg, backgroundColor: colors.surface },
  heroIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    minHeight: 120,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.text,
  },
  attach: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  imageRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: radius.md, backgroundColor: colors.surface },
  thumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: colors.surface2 },
  card: { gap: 8, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  note: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 10, backgroundColor: colors.surface },
});
