import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

import { Button, Card, Icon, Row, T, colors } from './ui';
import { errorMessage, supabase } from '@/lib/supabase';

/**
 * Gravação de áudio da corrida, para segurança (Velo 33).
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

  if (!mod || nativeOk === false) {
    return (
      <Card style={styles.card}>
        <Row gap={10}>
          <Icon name="mic-outline" size={22} color={colors.muted} />
          <T v="caption" style={{ flex: 1 }}>
            Gravação de áudio disponível após atualizar o app (precisa de APK novo).
          </T>
        </Row>
      </Card>
    );
  }

  if (nativeOk === null) {
    // Prova em andamento: mostra um cartão neutro enquanto espera.
    return (
      <Card style={styles.card}>
        <Row gap={10}>
          <ActivityIndicator color={colors.brand} />
          <T v="caption" style={{ flex: 1 }}>
            Verificando a gravação de áudio…
          </T>
        </Row>
      </Card>
    );
  }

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

  async function start() {
    setBusy(true);
    try {
      const perm = await mod.AudioModule.requestRecordingPermissionsAsync();
      if (perm.status !== 'granted') {
        setDenied(true);
        return;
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
    } catch (e) {
      Alert.alert('Não foi possível gravar', errorMessage(e));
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

  return (
    <Card style={styles.card}>
      <Row gap={10} style={{ alignItems: 'center' }}>
        <Icon
          name={state.isRecording ? 'mic' : 'mic-outline'}
          size={22}
          color={state.isRecording ? colors.danger : colors.brand}
        />
        <View style={{ flex: 1 }}>
          <T v="strong">{state.isRecording ? `Gravando… ${mm}:${ss}` : 'Gravar áudio da corrida'}</T>
          <T v="caption">
            {state.isRecording
              ? 'A outra parte foi avisada no chat. O áudio fica no seu aparelho.'
              : role === 'driver'
                ? 'Grave o áudio da viagem para sua segurança. A passageira é avisada no chat.'
                : 'Grave o áudio da viagem para sua segurança. O motorista é avisado no chat.'}
          </T>
        </View>
        {busy ? (
          <ActivityIndicator color={colors.brand} />
        ) : (
          <Button
            title={state.isRecording ? 'Parar' : 'Gravar'}
            icon={state.isRecording ? 'stop' : 'mic-outline'}
            variant={state.isRecording ? 'danger' : 'secondary'}
            size="md"
            onPress={state.isRecording ? stop : start}
          />
        )}
      </Row>
      {denied && (
        <T v="caption" style={{ color: colors.danger }}>
          Permissão de microfone negada. Libere em Configurações do celular › Apps › VELO › Permissões.
        </T>
      )}
      {!state.isRecording && uri && (
        <T v="caption">Áudio da corrida salvo neste aparelho.</T>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, borderColor: colors.border },
});
