import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { errorMessage, supabase } from '@/lib/supabase';

interface SupportMsg {
  id: string;
  from_agent: boolean;
  agent_name: string | null;
  body: string;
  created_at: string;
}

const QUICK_DRIVER = ['Problema com uma corrida', 'Dúvida sobre ganhos', 'Problema no app', 'Documentos'];
const QUICK_PASSENGER = ['Esqueci um objeto no carro', 'Problema com uma corrida', 'Dúvida sobre valor', 'Problema no app'];
const time = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * Fale com a VELO: atendimento por pessoas da equipe (sem robô). A conversa cai no
 * painel; quem responde assina com o próprio nome e o usuário recebe notificação.
 */
export default function Suporte() {
  const { profile } = useAuth();
  const [msgs, setMsgs] = useState<SupportMsg[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [missing, setMissing] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const quick = profile?.role === 'driver' ? QUICK_DRIVER : QUICK_PASSENGER;

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('support_my_messages');
    if (error) return setMissing(true);
    setMsgs(((data as { messages: SupportMsg[] } | null)?.messages ?? []) as SupportMsg[]);
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    // resposta chega por notificação; reforço a cada 15 s com a tela aberta
    const t = setInterval(load, 15000);
    const push = Notifications.addNotificationReceivedListener((n) => {
      if ((n.request.content.data as { type?: string } | undefined)?.type === 'support') load();
    });
    return () => {
      clearTimeout(first);
      clearInterval(t);
      push.remove();
    };
  }, [load]);

  async function send(body: string) {
    const b = body.trim();
    if (!b) return;
    setSending(true);
    const { error } = await supabase.rpc('support_send', { p_body: b });
    setSending(false);
    if (error) return Alert.alert('Não foi possível enviar', errorMessage(error));
    setText('');
    load();
  }

  const lastFromUser = msgs.length > 0 && !msgs[msgs.length - 1].from_agent;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding">
      <ScrollView
        ref={scroll}
        contentContainerStyle={{ padding: 16, gap: 10, flexGrow: 1 }}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <Icon name="people-outline" size={26} color={colors.brand} />
          </View>
          <T v="strong">Atendimento humano VELO</T>
          <T v="caption" style={{ textAlign: 'center' }}>
            Aqui quem responde é uma pessoa da nossa equipe, não um robô. Conte o que aconteceu; se for sobre uma corrida, diga o dia e o horário.
          </T>
          {missing && (
            <T v="caption" style={{ color: colors.danger, textAlign: 'center' }}>
              Atendimento indisponível no momento. Em emergência durante a corrida, use o botão SOS.
            </T>
          )}
        </View>

        {msgs.map((m) => (
          <View key={m.id} style={[styles.bubble, m.from_agent ? styles.theirs : styles.mine]}>
            {m.from_agent && <T style={styles.agent}>{m.agent_name || 'Equipe VELO'} · equipe VELO</T>}
            <T style={{ color: m.from_agent ? colors.text : '#FFFFFF', fontSize: 15, lineHeight: 20 }}>{m.body}</T>
            <T style={{ color: m.from_agent ? colors.muted : 'rgba(255,255,255,0.7)', fontSize: 11, alignSelf: 'flex-end' }}>{time(m.created_at)}</T>
          </View>
        ))}
        {lastFromUser && (
          <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
            Recebemos sua mensagem. Uma pessoa da equipe responde aqui e você recebe uma notificação.
          </T>
        )}
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={styles.bar}>
        {msgs.length === 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
            {quick.map((q) => (
              <Pressable key={q} onPress={() => setText(q + ': ')} style={styles.quick} accessibilityRole="button">
                <T style={{ fontFamily: fonts.semibold, fontSize: 13 }}>{q}</T>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={styles.inputRow}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Escreva para a equipe VELO"
            placeholderTextColor={colors.muted}
            style={styles.input}
            maxLength={1000}
            multiline
            accessibilityLabel="Mensagem para o atendimento"
          />
          <Pressable
            onPress={() => send(text)}
            disabled={!text.trim() || sending}
            accessibilityRole="button"
            accessibilityLabel="Enviar mensagem"
            style={[styles.send, (!text.trim() || sending) && { opacity: 0.4 }]}>
            <Icon name="send" size={20} color="#FFFFFF" />
          </Pressable>
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 8, padding: 16, borderRadius: radius.lg, backgroundColor: colors.surface, marginBottom: 6 },
  heroIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  bubble: { maxWidth: '85%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, gap: 2 },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.ink, borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface2, borderBottomLeftRadius: 6 },
  agent: { fontFamily: fonts.semibold, fontSize: 12, color: colors.brand },
  bar: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 10, backgroundColor: colors.bg },
  quick: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', backgroundColor: colors.bg },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingBottom: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 11,
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.text,
  },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
});
