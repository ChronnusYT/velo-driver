import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Card, Icon, Logo, Row, Screen, T, colors, fonts, radius, type IconName } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { registerPushToken } from '@/lib/notifications';
import { markPermissionsDone } from '@/lib/permissions';

/**
 * Permissões do aparelho (Pacote 40): aparece uma vez por aparelho, logo
 * depois do primeiro login. Explica para que serve cada permissão e pede uma
 * por uma. Nada é obrigatório para continuar, mas sem localização o app não
 * acha o embarque nem manda corridas.
 */

type Status = 'granted' | 'denied' | 'blocked' | 'unavailable' | 'checking';
type Key = 'location' | 'background' | 'notifications' | 'camera' | 'microphone';

type AudioModule = typeof import('expo-audio');
function audioModule(): AudioModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-audio') as AudioModule;
  } catch {
    return null;
  }
}

function toStatus(p: { status: string; canAskAgain?: boolean } | null | undefined): Status {
  if (!p) return 'unavailable';
  if (p.status === 'granted') return 'granted';
  return p.canAskAgain === false ? 'blocked' : 'denied';
}

async function check(key: Key): Promise<Status> {
  try {
    if (key === 'location') return toStatus(await Location.getForegroundPermissionsAsync());
    if (key === 'background') return toStatus(await Location.getBackgroundPermissionsAsync());
    if (key === 'notifications') return toStatus(await Notifications.getPermissionsAsync());
    if (key === 'camera') return toStatus(await ImagePicker.getCameraPermissionsAsync());
    const a = audioModule();
    if (!a?.AudioModule?.getRecordingPermissionsAsync) return 'unavailable';
    return toStatus(await a.AudioModule.getRecordingPermissionsAsync());
  } catch {
    return 'unavailable';
  }
}

async function ask(key: Key): Promise<Status> {
  try {
    if (key === 'location') return toStatus(await Location.requestForegroundPermissionsAsync());
    if (key === 'background') {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (fg.status !== 'granted') return toStatus(fg);
      return toStatus(await Location.requestBackgroundPermissionsAsync());
    }
    if (key === 'notifications') {
      const r = await Notifications.requestPermissionsAsync();
      if (r.status === 'granted') void registerPushToken();
      return toStatus(r);
    }
    if (key === 'camera') return toStatus(await ImagePicker.requestCameraPermissionsAsync());
    const a = audioModule();
    if (!a?.AudioModule?.requestRecordingPermissionsAsync) return 'unavailable';
    return toStatus(await a.AudioModule.requestRecordingPermissionsAsync());
  } catch {
    return 'unavailable';
  }
}

export default function Permissoes() {
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const [status, setStatus] = useState<Record<Key, Status>>({
    location: 'checking',
    background: 'checking',
    notifications: 'checking',
    camera: 'checking',
    microphone: 'checking',
  });
  const [busy, setBusy] = useState<Key | null>(null);

  const items: { key: Key; icon: IconName; title: string; why: string; important?: boolean }[] = [
    {
      key: 'location',
      icon: 'location-outline',
      title: 'Localização',
      why: isDriver ? 'Para receber corridas perto de você e navegar até o passageiro.' : 'Para marcar o embarque e mostrar o motorista chegando.',
      important: true,
    },
    ...(isDriver
      ? [
          {
            key: 'background' as Key,
            icon: 'navigate-circle-outline' as IconName,
            title: 'Localização com o app fechado',
            why: 'Para continuar recebendo corridas com a tela apagada. Escolha "Permitir o tempo todo".',
            important: true,
          },
        ]
      : []),
    {
      key: 'notifications',
      icon: 'notifications-outline',
      title: 'Notificações',
      why: isDriver ? 'Para avisar de corrida nova, mensagens e acerto.' : 'Para avisar quando o motorista aceitar e chegar.',
      important: true,
    },
    {
      key: 'camera',
      icon: 'camera-outline',
      title: 'Câmera',
      why: isDriver ? 'Para foto de perfil, documentos e a selfie do dia.' : 'Para a foto de perfil.',
    },
    {
      key: 'microphone',
      icon: 'mic-outline',
      title: 'Microfone',
      why: 'Só se você quiser gravar o áudio da corrida, para sua segurança.',
    },
  ];

  const refresh = useCallback(async () => {
    const keys: Key[] = ['location', 'background', 'notifications', 'camera', 'microphone'];
    const results = await Promise.all(keys.map((k) => check(k)));
    setStatus(Object.fromEntries(keys.map((k, i) => [k, results[i]])) as Record<Key, Status>);
  }, []);

  useEffect(() => {
    const t = setTimeout(refresh, 0);
    // voltou dos ajustes do celular: confere de novo
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [refresh]);

  async function allow(key: Key) {
    if (status[key] === 'blocked') return Linking.openSettings();
    setBusy(key);
    const r = await ask(key);
    setBusy(null);
    setStatus((s) => ({ ...s, [key]: r }));
  }

  async function allowAll() {
    for (const it of items) {
      if (status[it.key] === 'granted' || status[it.key] === 'unavailable' || status[it.key] === 'blocked') continue;
      // o microfone fica para quando a pessoa for gravar
      if (it.key === 'microphone') continue;
      setBusy(it.key);
      const r = await ask(it.key);
      setStatus((s) => ({ ...s, [it.key]: r }));
    }
    setBusy(null);
  }

  function finish() {
    markPermissionsDone();
    router.replace('/');
  }

  const visible = items.filter((it) => status[it.key] !== 'unavailable');
  const pending = visible.filter((it) => it.important && status[it.key] !== 'granted').length;

  return (
    <Screen variant="navy">
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 28 }}>
        <View style={{ alignItems: 'center', gap: 10, paddingTop: 8 }}>
          <Logo height={34} light />
          <T v="title" style={{ textAlign: 'center' }}>
            Antes de começar
          </T>
          <T v="caption" style={{ textAlign: 'center' }}>
            A VELO precisa de algumas permissões do celular. Você pode mudar quando quiser nos ajustes do aparelho.
          </T>
        </View>

        <Card style={{ padding: 0, overflow: 'hidden' }}>
          {visible.map((it, i) => {
            const st = status[it.key];
            const ok = st === 'granted';
            return (
              <Row key={it.key} gap={12} style={[styles.row, i > 0 && styles.sep]}>
                <View style={[styles.icon, ok && { backgroundColor: colors.brandBg }]}>
                  <Icon name={ok ? 'checkmark' : it.icon} size={20} color={ok ? colors.brand : colors.text} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <T style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
                    {it.title}
                    {it.important && !ok ? <T style={{ color: colors.danger, fontSize: 15 }}> *</T> : null}
                  </T>
                  <T v="caption" style={{ fontSize: 12.5, lineHeight: 17 }}>
                    {st === 'blocked' ? 'Bloqueada no celular. Toque em "Ajustes" para liberar.' : it.why}
                  </T>
                </View>
                {st === 'checking' || busy === it.key ? (
                  <ActivityIndicator color={colors.brand} />
                ) : ok ? (
                  <T style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.brand }}>Permitido</T>
                ) : (
                  <Button
                    title={st === 'blocked' ? 'Ajustes' : 'Permitir'}
                    size="md"
                    variant={st === 'blocked' ? 'secondary' : 'brand'}
                    style={{ minHeight: 36, paddingHorizontal: 12 }}
                    onPress={() => allow(it.key)}
                  />
                )}
              </Row>
            );
          })}
        </Card>

        {pending > 0 && (
          <T v="caption" style={{ fontSize: 12 }}>
            * Sem essas permissões {isDriver ? 'você não recebe corridas com o app fechado nem avisos de corrida nova' : 'o app não acha seu embarque nem avisa quando o motorista chega'}.
          </T>
        )}

        <View style={{ gap: 10 }}>
          {pending > 0 ? (
            <Button title="Permitir tudo" icon="checkmark-done-outline" onPress={allowAll} loading={busy !== null} />
          ) : (
            <Button title="Continuar" icon="arrow-forward" onPress={finish} />
          )}
          {pending > 0 && (
            <Pressable onPress={finish} accessibilityRole="button" style={{ alignItems: 'center', paddingVertical: 12 }}>
              <T style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.darkText }}>Agora não</T>
            </Pressable>
          )}
        </View>
        {Platform.OS === 'android' && isDriver && status.background !== 'granted' && (
          <View style={styles.tip}>
            <Icon name="information-circle-outline" size={18} color={colors.darkMuted} />
            <T v="caption" style={{ flex: 1, fontSize: 12 }}>
              No Android, a localização com o app fechado abre a tela de ajustes: escolha &quot;Permitir o tempo todo&quot; e volte.
            </T>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 64, alignItems: 'center' },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  tip: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 12, borderRadius: radius.md, backgroundColor: 'rgba(255,255,255,0.06)' },
});
