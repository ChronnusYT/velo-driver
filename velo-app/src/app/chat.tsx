import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { errorMessage, supabase } from '@/lib/supabase';
import type { RideMessage } from '@/lib/types';

const QUICK_DRIVER = ['Estou a caminho', 'Cheguei ao local', 'Estou no trânsito, já chego'];
const QUICK_PASSENGER = ['Já estou no local', 'Estou descendo', 'Pode me esperar 2 min?'];

const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Chat da corrida: motorista e passageiro conversam sem expor o telefone. */
export default function Chat() {
  const { ride } = useLocalSearchParams<{ ride: string }>();
  const { session, profile } = useAuth();
  const uid = session?.user.id;
  const [msgs, setMsgs] = useState<RideMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const load = useCallback(async () => {
    if (!ride) return;
    const { data } = await supabase
      .from('ride_messages')
      .select('*')
      .eq('ride_id', ride)
      .order('created_at', { ascending: true })
      .limit(200);
    setMsgs((data as RideMessage[]) ?? []);
  }, [ride]);

  useEffect(() => {
    if (!ride) return;
    const t = setTimeout(load, 0);
    // mensagens novas chegam na hora (e um reforço a cada 10 s)
    const ch = supabase
      .channel(`chat-${ride}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ride_messages', filter: `ride_id=eq.${ride}` }, (p) =>
        setMsgs((list) => (list.some((m) => m.id === (p.new as RideMessage).id) ? list : [...list, p.new as RideMessage]))
      )
      .subscribe();
    const poll = setInterval(load, 30000);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
      supabase.removeChannel(ch);
    };
  }, [ride, load]);

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [msgs.length]);

  async function send(body: string) {
    const b = body.trim();
    if (!b || !ride || sending) return;
    setSending(true);
    const { data, error } = await supabase.rpc('send_ride_message', { p_ride_id: ride, p_body: b });
    setSending(false);
    if (error) return Alert.alert('Mensagem não enviada', errorMessage(error));
    setText('');
    const m = data as RideMessage;
    if (m?.id) setMsgs((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
  }

  const quick = profile?.role === 'driver' ? QUICK_DRIVER : QUICK_PASSENGER;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, gap: 8, flexGrow: 1 }}>
        {msgs.length === 0 && (
          <View style={styles.empty}>
            <Icon name="chatbubbles-outline" size={34} color={colors.muted} />
            <T v="caption" style={{ textAlign: 'center' }}>
              Converse aqui durante a corrida. Seu número de telefone não aparece para a outra pessoa.
            </T>
          </View>
        )}
        {msgs.map((m) => {
          const mine = m.sender_id === uid;
          return (
            <View key={m.id} style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
              <T style={{ color: mine ? '#FFFFFF' : colors.text, fontSize: 15, lineHeight: 20 }}>{m.body}</T>
              <T style={{ color: mine ? 'rgba(255,255,255,0.7)' : colors.muted, fontSize: 11, alignSelf: 'flex-end' }}>{time(m.created_at)}</T>
            </View>
          );
        })}
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={styles.bar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
          {quick.map((q) => (
            <Pressable key={q} onPress={() => send(q)} style={styles.quick} accessibilityRole="button">
              <T style={{ fontFamily: fonts.semibold, fontSize: 13 }}>{q}</T>
            </Pressable>
          ))}
        </ScrollView>
        <View style={styles.inputRow}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Escreva uma mensagem"
            placeholderTextColor={colors.muted}
            style={styles.input}
            maxLength={500}
            multiline
            accessibilityLabel="Mensagem"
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
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  bubble: { maxWidth: '80%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, gap: 2 },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.ink, borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface2, borderBottomLeftRadius: 6 },
  bar: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 10, backgroundColor: colors.bg },
  quick: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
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
