import { useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Icon, T, colors, fonts } from '@/components/ui';
import { UpdateOverlay } from '@/components/update-overlay';
import { installUpdateInteractive, type UpdateStage } from '@/lib/app-version';
import { supabase } from '@/lib/supabase';
import {
  clearAvailableUpdate,
  consumePendingUpdateTap,
  dismissAvailableUpdate,
  useUpdateNotify,
} from '@/lib/update-notify';

/**
 * Banner de atualização disponível (Pacote 34).
 *
 * Aparece só nas telas principais (mapa do passageiro e do motorista),
 * flutuando no topo. O botão "Atualizar agora" inicia o fluxo interativo
 * que já existe (installUpdateInteractive + UpdateOverlay, estilo
 * instalação do iPhone): verifica, baixa, instala e reinicia o app.
 * Durante corrida ativa, o fluxo só baixa e não reinicia no meio da corrida.
 * O "X" dispensa o banner desta versão — uma versão mais nova mostra de novo.
 */
export function UpdateBanner() {
  const pathname = usePathname();
  // Só aparece nas telas principais (mapa do passageiro e do motorista).
  if (pathname !== '/passenger' && pathname !== '/driver') return null;
  return <UpdateBannerInner />;
}

function UpdateBannerInner() {
  const notify = useUpdateNotify();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const [installing, setInstalling] = useState(false);
  const [stage, setStage] = useState<UpdateStage>('verificando');
  const [progress, setProgress] = useState(0);
  const [overlayError, setOverlayError] = useState<string | null>(null);

  const visible = notify.available && !notify.dismissed;

  // Toque na notificação local: abre a tela de atualização (Configurações).
  useEffect(() => {
    if (!notify.tapPending) return;
    if (!consumePendingUpdateTap()) return;
    if (pathname !== '/config') router.push('/config');
  }, [notify.tapPending, pathname]);

  function closeOverlay() {
    const hadError = overlayError !== null;
    setInstalling(false);
    setOverlayError(null);
    // Erro no reinício: a atualização já foi baixada e será aplicada na
    // próxima abertura a frio — não há mais nada esperando.
    if (hadError) clearAvailableUpdate();
  }

  async function startUpdate() {
    if (installing) return;
    // Corrida ativa: o fluxo interativo só baixa e não reinicia no meio
    // da corrida (consulta única, sem assinar o tempo real).
    let hasActiveRide = false;
    try {
      const { data } = await supabase.rpc('get_active_ride');
      hasActiveRide = !!data;
    } catch {
      hasActiveRide = false;
    }
    setStage('verificando');
    setProgress(0);
    setOverlayError(null);
    setInstalling(true);
    const result = await installUpdateInteractive(
      {
        onStage: (s, p) => {
          setStage(s);
          setProgress(p);
        },
      },
      { hasActiveRide },
    );
    if (result === 'instalado') {
      // O app reinicia dentro do reloadAsync; quase nunca chega aqui.
      clearAvailableUpdate();
      return;
    }
    if (result === 'atualizado') {
      clearAvailableUpdate();
      setInstalling(false);
      Alert.alert('Tudo certo', 'Você já está na última versão.');
      return;
    }
    if (result === 'adiado-corrida') {
      clearAvailableUpdate();
      setInstalling(false);
      Alert.alert(
        'Atualização baixada',
        'Feche o app por completo e abra de novo para usar a versão nova.',
      );
      return;
    }
    if (result === 'falha-reinicio') {
      // O overlay mostra a tela de erro ("Não foi possível reiniciar").
      setOverlayError('falha-reinicio');
      return;
    }
    if (result === 'indisponivel') {
      clearAvailableUpdate();
      setInstalling(false);
      Alert.alert(
        'Atualização',
        'Atualização automática indisponível nesta versão do app.',
      );
      return;
    }
    if (result === 'baixado') {
      setInstalling(false);
      Alert.alert(
        'Atualização em andamento',
        'Já há uma atualização em andamento. Aguarde um pouco e tente de novo.',
      );
      return;
    }
    // Mensagem de erro da verificação ou do download.
    setInstalling(false);
    Alert.alert('Não foi possível atualizar', result);
  }

  if (!visible && !installing) return null;

  return (
    <>
      {visible && (
        <View
          style={{
            position: 'absolute',
            top: insets.top + 8,
            left: 12,
            right: 12,
            zIndex: 50,
          }}>
          <Card
            style={{
              padding: 12,
              gap: 10,
              backgroundColor: colors.bg,
              shadowColor: '#111418',
              shadowOpacity: 0.15,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 4 },
              elevation: 6,
            }}>
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
              <Icon name="cloud-download-outline" size={24} color={colors.brand} />
              <View style={{ flex: 1, gap: 2 }}>
                <T style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
                  Nova atualização disponível
                </T>
                <T style={{ color: colors.muted, fontSize: 13 }}>
                  Toque em Atualizar agora para instalar a versão mais recente do Velo
                  Driver.
                </T>
              </View>
              <Pressable
                onPress={dismissAvailableUpdate}
                accessibilityRole="button"
                accessibilityLabel="Dispensar aviso de atualização"
                hitSlop={8}>
                <Icon name="close-outline" size={20} color={colors.muted} />
              </Pressable>
            </View>
            <Button
              title="Atualizar agora"
              icon="cloud-download-outline"
              size="md"
              onPress={startUpdate}
            />
          </Card>
        </View>
      )}
      <UpdateOverlay
        visible={installing}
        stage={stage}
        progress={progress}
        error={overlayError}
        onClose={closeOverlay}
      />
    </>
  );
}
