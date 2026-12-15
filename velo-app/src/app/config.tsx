import { GIROBACK_VISIVEL } from '@/lib/features';
import * as Speech from 'expo-speech';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { AccordionGroup, GroupLabel } from '@/components/accordion';
import { CallPreferences } from '@/components/call-preferences';
import { MenuRow, MenuSection, ToggleRow } from '@/components/menu-list';
import { MapStylePicker } from '@/components/map-style-picker';
import { PassengerConfigGroups } from '@/components/passenger-config-groups';
import { Icon, Segmented, T, colors, fonts } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { UpdateOverlay } from '@/components/update-overlay';
import {
  PACOTE,
  VERSAO,
  installUpdateInteractive,
  updateInfo,
  type UpdateStage,
} from '@/lib/app-version';
import { EARNINGS_CARDS, resetSettings, speak, updateSettings, useSettings } from '@/lib/settings';
import { supabase } from '@/lib/supabase';
import { stopBackgroundLocation } from '@/lib/background-location';

type VoiceOption = { id: string; label: string; tags: string };

/**
 * Pacote 40: as vozes do celular vêm com códigos (pt-br-x-afs-local, "Voz 3"…).
 * Cada uma ganha um nome fácil de lembrar, inspirado em lugares do RN, e
 * etiquetas úteis: se funciona sem internet e se é de alta qualidade.
 * Não damos nome de pessoa (homem/mulher) porque o celular nem sempre diz
 * se a voz é feminina ou masculina — e um nome errado confundiria.
 */
const VOICE_NAMES = ['Natal', 'Mossoró', 'Pipa', 'Seridó', 'Potengi', 'Tibau', 'Genipabu', 'Caicó', 'Touros', 'Maracajaú', 'Galinhos', 'Martins'];

function voiceOptions(list: Speech.Voice[]): VoiceOption[] {
  const pt = list.filter((v) => /^pt[-_]BR/i.test(v.language));
  // o Android lista a mesma voz duas vezes (no aparelho e pela internet): fica a do aparelho
  const seen = new Map<string, Speech.Voice>();
  for (const v of pt) {
    const base = v.identifier.replace(/[-_](local|network)$/i, '');
    const prev = seen.get(base);
    if (!prev || (/network/i.test(prev.identifier) && !/network/i.test(v.identifier))) seen.set(base, v);
  }
  return [...seen.values()].map((v, i) => {
    const n = `${v.identifier} ${v.name}`.toLowerCase();
    const kind = /female|feminina/.test(n) ? 'feminina' : /\bmale\b|masculina/.test(n) ? 'masculina' : null;
    const tags = [
      kind,
      /network|online/.test(n) ? 'usa internet' : 'funciona sem internet',
      String(v.quality).toLowerCase() === 'enhanced' ? 'alta qualidade' : null,
    ].filter(Boolean);
    return { id: v.identifier, label: `Voz ${VOICE_NAMES[i % VOICE_NAMES.length]}${i >= VOICE_NAMES.length ? ` ${Math.floor(i / VOICE_NAMES.length) + 1}` : ''}`, tags: tags.join(' · ') };
  });
}

const MAP_NAME = { auto: 'automático', velo: 'claro', noite: 'noturno', padrao: 'colorido' } as const;

/**
 * Configuração: grupos retráteis por perfil (antes, uma lista longa de seções).
 * Motorista: Chamadas, Voz e mapa, Recebimento, Veículo e documentos.
 * Passageiro: Conta (perfil, pagamento, Velo Cash, segurança, suporte,
 * termos), Voz e mapa, Notificações e sons, Privacidade e acessibilidade.
 * Nada some: as opções só mudaram de lugar — inclusive "Buscar atualização"
 * e "Restaurar configurações", que ficam abaixo dos grupos.
 * Pacote 36: a Configuração agora também tem "Sair" no fim — é para cá que
 * o botão de engrenagem da tela inicial (passageiro e motorista) leva.
 */
/** Corrida ativa do usuário logado (mesmo RPC do hook useActiveRide). */
async function checkActiveRide(): Promise<'sim' | 'nao' | 'desconhecido'> {
  try {
    const { data, error } = await supabase.rpc('get_active_ride');
    if (error) return 'desconhecido';
    return data ? 'sim' : 'nao';
  } catch {
    return 'desconhecido';
  }
}

export default function Config() {
  const s = useSettings();
  const upd = updateInfo();
  const { profile, signOut } = useAuth();
  const isDriver = profile?.role === 'driver';
  const [voices, setVoices] = useState<VoiceOption[]>([]);

  // --- Fluxo de atualização estilo iPhone (Pacote 30/31, religado no 35) ---
  // Antes este arquivo usava só applyUpdateNow (só baixa, sem reiniciar) e
  // o UpdateOverlay ficava sem uso. Agora o botão "Buscar atualização" abre
  // a tela cheia de instalação e o app fecha e abre sozinho. A trava
  // busyRef impede dois toques ao mesmo tempo; a trava updateRunning em
  // app-version.ts impede rodar junto com outra verificação.
  const [overlay, setOverlay] = useState<{ visible: boolean; stage: UpdateStage; progress: number }>({
    visible: false,
    stage: 'verificando',
    progress: 0,
  });
  const [overlayError, setOverlayError] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const busyRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const buscarAtualizacao = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setOverlayError(false);
    setOverlay({ visible: true, stage: 'verificando', progress: 0.05 });
    try {
      const ride = await checkActiveRide();
      const r = await installUpdateInteractive(
        { onStage: (stage, progress) => setOverlay((o) => ({ ...o, stage, progress })) },
        // Sem confirmação de corrida ativa, não reinicia: baixa e aplica depois.
        { hasActiveRide: ride !== 'nao' },
      );
      if (r === 'atualizado') {
        setOverlay((o) => ({ ...o, visible: false }));
        showToast(`Você já está na versão mais recente · pacote ${PACOTE}`);
      } else if (r === 'adiado-corrida') {
        setOverlay((o) => ({ ...o, visible: false }));
        Alert.alert(
          'Atualização disponível',
          ride === 'sim'
            ? 'Você tem uma corrida em andamento. A atualização já foi baixada e será aplicada quando a corrida terminar.'
            : 'Não consegui confirmar se há uma corrida em andamento. A atualização já foi baixada e será aplicada na próxima abertura do app.',
        );
      } else if (r === 'falha-reinicio') {
        // O overlay fica aberto no estado de erro (com o passo a passo manual).
        setOverlayError(true);
      } else if (r === 'indisponivel') {
        setOverlay((o) => ({ ...o, visible: false }));
        Alert.alert('Atualização', 'Atualização automática indisponível nesta versão do app.');
      } else if (r === 'instalado') {
        // Na prática o app já reiniciou dentro do reloadAsync antes de chegar aqui.
      } else {
        setOverlay((o) => ({ ...o, visible: false }));
        Alert.alert('Não foi possível atualizar', r);
      }
    } finally {
      busyRef.current = false;
    }
  }, [showToast]);

  useEffect(() => {
    Speech.getAvailableVoicesAsync()
      .then((list) => {
        setVoices(voiceOptions(list));
      })
      .catch(() => setVoices([]));
  }, []);

  const test = () => speak('Em 200 metros, vire à direita. Semáforo à frente.', { force: true });

  // Pacote 36: "Sair" no fim da Configuração. Motorista online: tira do
  // online e para a localização em segundo plano antes de sair, igual ao
  // "Sair" do Menu (driver.tsx).
  const logout = useCallback(() => {
    Alert.alert('Sair da conta?', 'Você pode entrar de novo quando quiser.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: async () => {
          if (isDriver) {
            try {
              await stopBackgroundLocation();
            } catch {
              // sem localização em segundo plano: segue para sair
            }
            try {
              await supabase.rpc('set_driver_online', { p_online: false });
            } catch {
              // sem conexão: segue para sair
            }
          }
          await signOut();
          router.replace('/');
        },
      },
    ]);
  }, [isDriver, signOut]);

  return (
    <>
    <ScrollView
      contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
      style={{ backgroundColor: colors.surface }}
      keyboardShouldPersistTaps="handled">
      {/* Pacote 40: Configuração = Conta + Preferências + Ajuda e segurança + Sobre o app.
          Nada aqui se repete no Menu. */}
      <MenuSection title="Conta">
        <MenuRow icon="person-outline" title="Meu perfil" subtitle={isDriver ? 'Nome, telefone e tipo de cadastro' : 'Nome, foto e telefone'} onPress={() => router.push('/perfil')} />
        <MenuRow icon="document-lock-outline" title="Termos e privacidade" onPress={() => router.push('/termos')} last />
      </MenuSection>

      <T v="overline" style={{ paddingHorizontal: 6, marginBottom: -8 }}>
        PREFERÊNCIAS
      </T>
      {isDriver ? (
        <>
          <AccordionGroup icon="call-outline" title="Chamadas" subtitle="Tipos de corrida, pagamento, áreas e metas">
            <CallPreferences embedded />
            <MenuRow
              icon="ban-outline"
              title="Áreas onde não quero corridas"
              subtitle="Bairros ou locais que você não atende"
              onPress={() => router.push('/areas-bloqueadas')}
            />
            {/* Pacote 42: metas do selo de rentabilidade na chamada */}
            <GroupLabel>Selo de rentabilidade na chamada</GroupLabel>
            <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 10 }}>
              <T v="caption" style={{ fontSize: 12.5 }}>
                A chamada mostra Ótima quando bate as duas metas, Média quando bate uma e Baixa quando não bate nenhuma. Conta o que você recebe, do embarque ao destino.
              </T>
              <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>Meta por km</T>
              <Segmented
                value={String(s.profitKmCents)}
                onChange={(k) => updateSettings({ profitKmCents: Number(k) })}
                options={[150, 200, 250, 300].map((v) => ({ key: String(v), label: `R$ ${(v / 100).toFixed(2).replace('.', ',')}` }))}
              />
              <T style={{ fontFamily: fonts.semibold, fontSize: 14 }}>Meta por hora</T>
              <Segmented
                value={String(s.profitHourCents)}
                onChange={(k) => updateSettings({ profitHourCents: Number(k) })}
                options={[2500, 3000, 4000, 5000].map((v) => ({ key: String(v), label: `R$ ${v / 100}` }))}
              />
            </View>
          </AccordionGroup>

          <AccordionGroup
            icon="volume-high-outline"
            title="Voz e mapa"
            subtitle={`Voz ${s.voice ? 'ligada' : 'desligada'} · Mapa ${MAP_NAME[s.mapType]} · ${s.navApp === 'waze' ? 'Waze' : 'Google Maps'}`}>
            <GroupLabel>Voz</GroupLabel>
            <ToggleRow
              icon="volume-high-outline"
              title="Voz da navegação"
              subtitle="Fala as curvas e os semáforos"
              value={s.voice}
              onChange={(v) => updateSettings({ voice: v })}
            />
            <ToggleRow
              icon="megaphone-outline"
              title="Anunciar corridas"
              subtitle="Fala o valor e a distância da oferta"
              value={s.announceOffers}
              onChange={(v) => updateSettings({ announceOffers: v })}
            />
            <ToggleRow
              icon="phone-portrait-outline"
              title="Vibrar com nova corrida"
              value={s.vibrate}
              onChange={(v) => updateSettings({ vibrate: v })}
            />
            <GroupLabel>Tipo de voz</GroupLabel>
            <View style={{ padding: 12, gap: 12 }}>
              <T v="caption">Velocidade da fala</T>
              <Segmented
                options={[
                  { key: '0.85', label: 'Devagar' },
                  { key: '1', label: 'Normal' },
                  { key: '1.15', label: 'Rápida' },
                ]}
                value={String(s.voiceRate) as '0.85' | '1' | '1.15'}
                onChange={(k) => updateSettings({ voiceRate: Number(k) })}
              />
            </View>
            {[{ id: '', label: 'Padrão do celular', tags: 'a voz que o celular já usa' }, ...voices].map((v, i, arr) => {
              const on = (s.voiceId ?? '') === v.id;
              return (
                <Pressable
                  key={v.id || 'default'}
                  onPress={() => {
                    updateSettings({ voiceId: v.id || null });
                    setTimeout(test, 50);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 16,
                    minHeight: 52,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                    backgroundColor: pressed ? colors.surface : colors.bg,
                  })}>
                  <Icon name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.ink : '#9AA3AF'} />
                  <View style={{ flex: 1, paddingVertical: 8 }}>
                    <T style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 15 }}>{v.label}</T>
                    {!!v.tags && (
                      <T v="caption" style={{ fontSize: 12 }}>
                        {v.tags}
                      </T>
                    )}
                  </View>
                  {on && <Icon name="volume-high-outline" size={18} color={colors.brand} />}
                </Pressable>
              );
            })}
            {!voices.length && (
              <T v="caption" style={{ paddingHorizontal: 16, paddingBottom: 12, fontSize: 12 }}>
                Este celular não informou vozes em português. Será usada a voz padrão do sistema.
              </T>
            )}
            <MenuRow icon="play-circle-outline" title="Ouvir exemplo" onPress={test} last />
            <GroupLabel>Mapa</GroupLabel>
            <MapStylePicker value={s.mapType} onChange={(k) => updateSettings({ mapType: k })} />
            <MenuRow
              icon="car-outline"
              title="Trânsito no mapa"
              subtitle="Indisponível no mapa VELO (o MapLibre não mostra trânsito)"
            />
            <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
              <T v="caption" style={{ fontSize: 11, textAlign: 'center' }}>
                Créditos do mapa: © OpenFreeMap · © OpenMapTiles · © colaboradores do OpenStreetMap
              </T>
            </View>
            <GroupLabel>Navegação</GroupLabel>
            {([
              { key: 'ask', label: 'Perguntar sempre', icon: 'help-circle-outline' },
              { key: 'velo', label: 'GPS da VELO', icon: 'navigate-circle-outline' },
              { key: 'waze', label: 'Abrir o Waze', icon: 'navigate-outline' },
              { key: 'google', label: 'Abrir o Google Maps', icon: 'map-outline' },
            ] as const).map((o, i) => {
              const on = s.onAccept === o.key;
              return (
                <Pressable
                  key={o.key}
                  onPress={() => updateSettings({ onAccept: o.key, ...(o.key === 'waze' || o.key === 'google' ? { navApp: o.key } : {}) })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 16,
                    minHeight: 54,
                    borderTopWidth: i ? 1 : 0,
                    borderTopColor: colors.border,
                    backgroundColor: pressed ? colors.surface : colors.bg,
                  })}>
                  <Icon name={o.icon} size={22} color={colors.text} />
                  <T style={{ flex: 1, fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 15 }}>{o.label}</T>
                  <Icon name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.ink : '#9AA3AF'} />
                </Pressable>
              );
            })}
            <View style={{ padding: 12 }}>
              <T v="caption" style={{ marginBottom: 8 }}>Navegação externa</T>
              <Segmented
                options={[
                  { key: 'waze', label: 'Waze', icon: 'navigate' },
                  { key: 'google', label: 'Google Maps', icon: 'map' },
                ]}
                value={s.navApp}
                onChange={(k) => updateSettings({ navApp: k })}
              />
              <T v="caption" style={{ fontSize: 12, marginTop: 8 }}>
                O GPS da VELO mostra semáforos, fala as curvas e fica dentro do app. Waze e Maps abrem em outro app; volte à VELO para marcar embarque e finalizar.
              </T>
            </View>
          </AccordionGroup>

          {/* Pacote 40: Pix, Ganhos e Acerto ficam só no Menu; aqui só o visual do painel do topo */}
          <AccordionGroup icon="speedometer-outline" title="Painel de ganhos" subtitle="O que aparece no topo do mapa">
            {EARNINGS_CARDS.filter((c) => GIROBACK_VISIVEL || c.key !== 'giro').map((c, i, arr) => {
              const on = s.earningsCards.includes(c.key);
              return (
                <ToggleRow
                  key={c.key}
                  icon={c.key === 'rating' ? 'star-outline' : c.key === 'giro' ? 'repeat-outline' : 'wallet-outline'}
                  title={c.title}
                  subtitle={c.subtitle}
                  value={on}
                  last={i === arr.length - 1}
                  onChange={(v) => {
                    const next = v
                      ? EARNINGS_CARDS.map((x) => x.key).filter((k) => k === c.key || s.earningsCards.includes(k))
                      : s.earningsCards.filter((k) => k !== c.key);
                    if (!next.length) return Alert.alert('Painel de ganhos', 'Deixe pelo menos um cartão ligado.');
                    updateSettings({ earningsCards: next });
                  }}
                />
              );
            })}
            <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
              <T v="caption" style={{ fontSize: 12 }}>
                Arraste o painel do topo para o lado para ver cada cartão. Segure o painel para voltar aqui.
              </T>
            </View>
          </AccordionGroup>

        </>
      ) : (
        <PassengerConfigGroups />
      )}

      <MenuSection title="Ajuda e segurança">
        <MenuRow icon="shield-half-outline" title="Central de segurança" subtitle={isDriver ? 'SOS, emergência e dicas' : 'SOS, PIN, contatos de confiança e dicas'} onPress={() => router.push('/seguranca')} />
        <MenuRow icon="chatbubbles-outline" title="Fale com a VELO" subtitle="Atendimento por pessoas, não robô" onPress={() => router.push('/suporte')} />
        <MenuRow icon="bulb-outline" title="Sugerir melhoria" subtitle="Sua ideia vai direto para a equipe" onPress={() => router.push('/sugestao')} />
        <MenuRow
          icon="help-buoy-outline"
          title="Dúvidas frequentes"
          onPress={() => router.push({ pathname: '/seguranca', params: { aba: 'ajuda' } })}
          last
        />
      </MenuSection>

      <MenuSection title="Sobre o app">
        <MenuRow
          icon="cloud-download-outline"
          title="Buscar atualização"
          subtitle={`Versão ${VERSAO} · pacote ${PACOTE}${upd.date ? ` · atualizado em ${upd.date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ' · versão do APK'}`}
          last
          onPress={buscarAtualizacao}
        />
      </MenuSection>

      <MenuSection>
        <MenuRow
          icon="refresh-outline"
          title="Restaurar configurações"
          danger
          last
          onPress={() =>
            Alert.alert('Restaurar configurações?', isDriver ? 'Voz, mapa e avisos voltam ao padrão da VELO.' : 'Mapa e pagamento voltam ao padrão da VELO.', [
              { text: 'Cancelar', style: 'cancel' },
              { text: 'Restaurar', style: 'destructive', onPress: resetSettings },
            ])
          }
        />
      </MenuSection>

      <MenuSection>
        <MenuRow
          icon="log-out-outline"
          title="Sair da conta"
          danger
          last
          onPress={logout}
        />
      </MenuSection>
    </ScrollView>
    {toast && (
      <View
        style={{
          position: 'absolute',
          bottom: 24,
          alignSelf: 'center',
          backgroundColor: colors.ink,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 999,
        }}>
        <T style={{ color: '#FFFFFF', fontSize: 14 }}>{toast}</T>
      </View>
    )}
    <UpdateOverlay
      visible={overlay.visible}
      stage={overlay.stage}
      progress={overlay.progress}
      error={
        overlayError
          ? 'Não foi possível reiniciar. A atualização já foi baixada. Feche o app por completo e abra novamente.'
          : null
      }
      onClose={() => {
        setOverlay((o) => ({ ...o, visible: false }));
        setOverlayError(false);
      }}
    />
    </>
  );
}
