import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

import { Button, Icon, Row, T, colors, fonts, radius } from './ui';
import { errorMessage, supabase } from '@/lib/supabase';

/**
 * Gravação de áudio da corrida, para segurança (Velo 33).
 * Pacote 40: na tela da corrida fica só um botão pequeno "Gravar áudio";
 * tocar abre um pop-up que explica e pede para ativar. A permissão do
 * microfone é pedida ali, e se estiver bloqueada o pop-up leva aos ajustes
 * do celular (antes, um aviso vermelho ficava fixo na tela).
 * - Só grava quando a pessoa toca em "Gravar áudio". A outra parte é avisada
 *   no chat da corrida quando a gravação começa.
 * - O arquivo fica no aparelho de quem gravou (não é enviado nesta versão);
 *   o banco só registra quando começou e terminou.
 * - Exige o módulo nativo expo-audio: sem APK novo, o cartão mostra que a
 *   gravação ainda não está disponível, e o resto do app continua normal.
 *
 * Blindagem (Pacote 33): o `require('expo-audio')` carrega o JS mesmo sem o
 * módulo nativo no APK, e o erro estourava dentro dos hooks do gravador
 * durante a renderização — tela branca nas duas telas da corrida. Por isso,
 * antes de montar qualquer hook, o cartão prova que o módulo nativo responde
 * (leitura leve do status da permissão, sem pedir nada e sem gravar). Só com
 * a prova positiva o componente interno monta. Sem prova, mostra
 * "indisponível" e o resto da tela continua normal.
 */

type AudioModule = typeof import('expo-audio');

const URI_KEY = 'velo.ride-audio.';

function loadAudioModule(): AudioModule | null {
  try {
    // carregado só aqui: um APK sem o módulo nativo não fecha ao receber a atualização
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-audio') as AudioModule;
  } catch {
    return null;
  }
}

/** Prova do módulo nativo que deu certo, guardada enquanto o app está aberto. */
let nativeProbeOk: boolean | null = null;

/**
 * Prova que o módulo nativo de áudio responde. Só lê o status atual da
 * permissão de microfone (não pede permissão, não grava nada). Se o APK não
 * tem o módulo nativo, a chamada lança e a prova falha. Nunca rejeita:
 * qualquer falha devolve false.
 */
async function probeNativeAudio(mod: AudioModule): Promise<boolean> {
  try {
    const audioModule = mod.AudioModule;
    if (!audioModule || typeof audioModule.getRecordingPermissionsAsync !== 'function') return false;
    if (typeof mod.useAudioRecorder !== 'function') return false;
    if (typeof mod.useAudioRecorderState !== 'function') return false;
    if (typeof mod.setAudioModeAsync !== 'function') return false;
    const result = await Promise.race([
      audioModule.getRecordingPermissionsAsync(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('tempo esgotado')), 3000)),
    ]);
    return result != null && typeof result === 'object';
  } catch {
    return false;
  }
}

/** Caminho do áudio gravado nesta corrida (só no aparelho). */
export function getRideAudioUri(rideId: string): string | null {
  try {
    return Storage.getItemSync(URI_KEY + rideId);
  } catch {
    return null;
  }
}

function saveRideAudioUri(rideId: string, uri: string) {
  try {
    Storage.setItemSync(URI_KEY + rideId, uri);
  } catch {
    // sem armazenamento: o registro no banco continua valendo
  }
}

export function RideAudioRecorder({
  rideId,
  role,
}: {
  rideId: string;
  role: 'driver' | 'passenger';
}) {
  const [mod] = useState<AudioModule | null>(() => loadAudioModule());
  // null = prova ainda não terminou; true/false = resultado da prova.
  const [nativeOk, setNativeOk] = useState<boolean | null>(() => nativeProbeOk);

  // A prova roda em efeito, nunca durante a renderização: nenhum hook do
  // gravador monta antes de saber que o módulo nativo responde.
  useEffect(() => {
    if (!mod || nativeProbeOk !== null) return;
    let alive = true;
    void probeNativeAudio(mod).then((ok) => {
      // só o sucesso fica guardado; a falha prova de novo na próxima montagem
      if (ok) nativeProbeOk = true;
      if (alive) setNativeOk(ok);
    });
    return () => {
      alive = false;
    };
  }, [mod]);

  // sem o módulo nativo (APK antigo) ou ainda verificando: não ocupa espaço na tela
  if (!mod || nativeOk !== true) return null;

  return <RideAudioRecorderInner mod={mod} rideId={rideId} role={role} />;
}

function RideAudioRecorderInner({
  mod,
  rideId,
  role,
}: {
  mod: AudioModule;
  rideId: string;
  role: 'driver' | 'passenger';
}) {
  const recorder = mod.useAudioRecorder(mod.RecordingPresets.HIGH_QUALITY);
  const state = mod.useAudioRecorderState(recorder);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [open, setOpen] = useState(false);
  const [uri, setUri] = useState<string | null>(() => getRideAudioUri(rideId));
  const recordingRef = useRef(false);
  const durationRef = useRef(0);
  const stopRef = useRef<() => Promise<void>>(async () => {});

  // Refs sincronizadas em efeito, nunca durante a renderização:
  // o lint (react-hooks/refs) barra ler/escrever ref no render.
  useEffect(() => {
    recordingRef.current = state.isRecording;
  }, [state.isRecording]);
  useEffect(() => {
    durationRef.current = state.durationMillis ?? 0;
  }, [state.durationMillis]);

  async function start(): Promise<'ok' | 'negado' | 'erro'> {
    setBusy(true);
    try {
      const perm = await mod.AudioModule.requestRecordingPermissionsAsync();
      if (perm.status !== 'granted') {
        setDenied(true);
        return 'negado';
      }
      await mod.setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        allowsBackgroundRecording: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      await supabase.rpc('ride_audio_start', { p_ride_id: rideId });
      // avisa a outra parte no chat da corrida
      await supabase.rpc('send_ride_message', {
        p_ride_id: rideId,
        p_body: 'Gravação de áudio de segurança iniciada.',
      });
      return 'ok';
    } catch (e) {
      Alert.alert('Não foi possível gravar', errorMessage(e));
      return 'erro';
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    try {
      await recorder.stop();
      const u = recorder.uri ?? null;
      if (u) {
        setUri(u);
        saveRideAudioUri(rideId, u);
      }
      const seconds = Math.max(0, Math.round(durationRef.current / 1000));
      await supabase.rpc('ride_audio_stop', {
        p_ride_id: rideId,
        p_duration_seconds: seconds,
      });
    } catch (e) {
      Alert.alert('Não foi possível parar a gravação', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    stopRef.current = stop;
  });

  // se a corrida acabar (ou a tela sair), para a gravação
  useEffect(() => {
    return () => {
      if (recordingRef.current) void stopRef.current();
    };
  }, []);

  const durationMs = state.durationMillis ?? 0;
  const mm = String(Math.floor(durationMs / 60000)).padStart(2, '0');
  const ss = String(Math.floor((durationMs % 60000) / 1000)).padStart(2, '0');

  const other = role === 'driver' ? 'o passageiro' : 'o motorista';

  async function confirmStart() {
    const r = await start();
    // com o microfone bloqueado o pop-up continua aberto, mostrando o atalho para os ajustes
    if (r !== 'negado') setOpen(false);
  }

  if (state.isRecording) {
    return (
      <View style={[styles.chip, styles.recording]} accessibilityLiveRegion="polite">
        <View style={styles.dot} />
        <T style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 14, color: colors.danger }}>Gravando áudio · {mm}:{ss}</T>
        {busy ? (
          <ActivityIndicator color={colors.danger} />
        ) : (
          <Pressable onPress={stop} accessibilityRole="button" accessibilityLabel="Parar gravação" hitSlop={8} style={styles.stopBtn}>
            <Icon name="stop" size={14} color="#FFFFFF" />
            <T style={{ fontFamily: fonts.bold, fontSize: 13, color: '#FFFFFF' }}>Parar</T>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <>
      <Pressable
        onPress={() => {
          setDenied(false);
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Gravar áudio da corrida"
        style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}>
        <Icon name="mic-outline" size={18} color={colors.text} />
        <T style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 14 }}>
          {uri ? 'Áudio salvo neste aparelho · gravar de novo' : 'Gravar áudio da corrida'}
        </T>
        <Icon name="chevron-forward" size={16} color={colors.muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={styles.backdrop} onPress={() => !busy && setOpen(false)} accessibilityLabel="Fechar">
          <Pressable style={styles.popup} onPress={() => {}}>
            <View style={styles.popIcon}>
              <Icon name={denied ? 'mic-off-outline' : 'mic-outline'} size={26} color={denied ? colors.danger : colors.brand} />
            </View>
            <T v="h2" style={{ textAlign: 'center' }}>
              {denied ? 'Microfone bloqueado' : 'Gravar o áudio da corrida?'}
            </T>
            {denied ? (
              <T v="caption" style={{ textAlign: 'center' }}>
                Para gravar, libere o microfone para a VELO nos ajustes do celular (Apps › VELO › Permissões) e volte aqui.
              </T>
            ) : (
              <View style={{ gap: 8, alignSelf: 'stretch' }}>
                {[
                  ['shield-checkmark-outline', 'Serve para a sua segurança durante a viagem.'],
                  ['chatbubble-ellipses-outline', `${other[0].toUpperCase()}${other.slice(1)} é avisado no chat quando começar.`],
                  ['phone-portrait-outline', 'O áudio fica só no seu aparelho. Você pode parar quando quiser.'],
                ].map(([icon, text]) => (
                  <Row key={text} gap={10}>
                    <Icon name={icon as 'mic-outline'} size={18} color={colors.muted} />
                    <T v="caption" style={{ flex: 1, color: colors.text }}>
                      {text}
                    </T>
                  </Row>
                ))}
              </View>
            )}
            <View style={{ gap: 8, alignSelf: 'stretch', marginTop: 4 }}>
              {denied ? (
                <Button title="Abrir ajustes do celular" icon="settings-outline" onPress={() => Linking.openSettings()} />
              ) : (
                <Button title="Começar a gravar" icon="mic" onPress={confirmStart} loading={busy} />
              )}
              <Button title="Agora não" variant="ghost" onPress={() => setOpen(false)} disabled={busy} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  recording: { borderColor: colors.danger, backgroundColor: colors.dangerBg },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  stopBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.danger, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  backdrop: { flex: 1, backgroundColor: 'rgba(6,16,58,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  popup: { width: '100%', maxWidth: 380, backgroundColor: colors.bg, borderRadius: radius.xl, padding: 20, gap: 12, alignItems: 'center' },
  popIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
});
