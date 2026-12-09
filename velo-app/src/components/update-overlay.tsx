/**
 * Overlay de atualização em tela cheia, estilo instalação do iPhone.
 *
 * - Logo VELO, anel girando, texto por etapa e barra de progresso com %.
 * - Bloqueia o botão voltar do Android e toques fora durante a instalação
 *   (é um Modal em tela cheia: não há "fora" para tocar).
 * - Só usa os tokens oficiais do Design System (Inter, #007F5B, #00CD95,
 *   #FFD200, #111418) e componentes de src/components/ui.tsx.
 * - Não cria dependência nova: o anel é uma borda animada e a barra é View.
 *
 * IMPORTANTE: o expo-updates não informa a % real do download. A barra é uma
 * indicação por etapa (verificação 5% → download 30% → instalação 90% →
 * reinício 100%) e avança sozinha até 80% enquanto baixa — é visual apenas,
 * para não parecer travada numa conexão lenta.
 */
import { useEffect, useState } from 'react';
import { Animated, BackHandler, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Logo, T, colors } from '@/components/ui';
import { PACOTE, VERSAO, type UpdateStage } from '@/lib/app-version';

const STAGE_TEXT: Record<UpdateStage, { title: string; subtitle: string }> = {
  verificando: { title: 'Procurando atualização…', subtitle: 'Só um instante.' },
  baixando: { title: 'Baixando atualização…', subtitle: 'Não feche o app.' },
  instalando: { title: 'Instalando…', subtitle: 'Quase lá.' },
  reiniciando: { title: 'Reiniciando…', subtitle: 'O app vai fechar e abrir sozinho.' },
};

interface UpdateOverlayProps {
  visible: boolean;
  stage: UpdateStage;
  /** Progresso por etapa, de 0 a 1. */
  progress: number;
  /** Quando não é nulo, mostra o estado de erro (falha no reinício). */
  error?: string | null;
  onClose: () => void;
}

export function UpdateOverlay({ visible, stage, progress, error, onClose }: UpdateOverlayProps) {
  const [spin] = useState(() => new Animated.Value(0));
  const [bar] = useState(() => new Animated.Value(0));
  const [creep, setCreep] = useState(0);

  // Anel girando: indica atividade, não é % real.
  useEffect(() => {
    if (!visible || error) return;
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 900, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [visible, error, spin]);

  // Enquanto baixa, a barra avança sozinha até 80% (visual apenas).
  useEffect(() => {
    if (!visible || error || stage !== 'baixando') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- zera o avanço visual ao recomeçar o download
    setCreep(0);
    const t = setInterval(() => setCreep((c) => Math.min(c + 0.02, 0.8)), 400);
    return () => clearInterval(t);
  }, [visible, error, stage]);

  // Bloqueia o botão voltar do Android durante a instalação.
  useEffect(() => {
    if (!visible || error) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [visible, error]);

  const shown = error ? 0 : Math.max(progress, stage === 'baixando' ? creep : 0);
  useEffect(() => {
    Animated.timing(bar, { toValue: shown, duration: 300, useNativeDriver: false }).start();
  }, [shown, bar]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const text = STAGE_TEXT[stage];

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent>
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 32,
          gap: 24,
        }}>
        <Logo mark height={72} />
        {error ? (
          <>
            <T v="title" style={{ textAlign: 'center' }}>
              Não foi possível reiniciar
            </T>
            <T style={{ textAlign: 'center', color: colors.muted }}>
              A atualização já foi baixada. Feche o app por completo e abra novamente para usar a
              versão nova.
            </T>
            <Button title="Entendi" onPress={onClose} style={{ alignSelf: 'stretch' }} />
          </>
        ) : (
          <>
            <Animated.View
              style={{
                width: 56,
                height: 56,
                borderRadius: 28,
                borderWidth: 4,
                borderColor: colors.surface2,
                borderTopColor: colors.brandBright,
                transform: [{ rotate }],
              }}
            />
            <View style={{ gap: 8, alignItems: 'center' }}>
              <T v="title" style={{ textAlign: 'center' }}>
                {text.title}
              </T>
              <T style={{ textAlign: 'center', color: colors.muted }}>{text.subtitle}</T>
            </View>
            <View style={{ alignSelf: 'stretch', gap: 8 }}>
              <View
                style={{
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: colors.surface2,
                  overflow: 'hidden',
                }}>
                <Animated.View
                  style={{
                    height: '100%',
                    borderRadius: 4,
                    backgroundColor: colors.brandBright,
                    width: bar.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                  }}
                />
              </View>
              <T v="caption" style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}>
                {`${Math.round(shown * 100)}%`}
              </T>
            </View>
            <T v="caption" style={{ textAlign: 'center' }}>
              {`Versão ${VERSAO} · pacote ${PACOTE}`}
            </T>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}
