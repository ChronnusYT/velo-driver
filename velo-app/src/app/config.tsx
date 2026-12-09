import * as Speech from 'expo-speech';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { AccordionGroup, GroupLabel } from '@/components/accordion';
import { CallPreferences } from '@/components/call-preferences';
import { MenuRow, MenuSection, ToggleRow } from '@/components/menu-list';
import { PassengerConfigGroups } from '@/components/passenger-config-groups';
import { ChoiceGrid, Icon, Segmented, T, colors, fonts } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { PACOTE, VERSAO, applyUpdateNow, updateInfo } from '@/lib/app-version';
import { EARNINGS_CARDS, resetSettings, speak, updateSettings, useSettings } from '@/lib/settings';

type VoiceOption = { id: string; label: string };

/** Nome amigável para as vozes do Android/iOS (que vêm com códigos). */
function voiceLabel(v: Speech.Voice, i: number) {
  const n = v.name.toLowerCase();
  const kind = /female|feminina|-f-|#female/.test(n) ? 'feminina' : /male|masculina|-m-|#male/.test(n) ? 'masculina' : null;
  const net = /network|online/.test(n) ? ' (internet)' : '';
  if (v.name && !/^pt-br-x-|^pt_br|^com\.apple/i.test(v.name) && v.name.length < 24) return v.name + net;
  return `Voz ${i + 1}${kind ? ` ${kind}` : ''}${net}`;
}

const MAP_NAME = { velo: 'VELO claro', noite: 'Noite', padrao: 'Colorido' } as const;

/**
 * Configuração: grupos retráteis por perfil (antes, uma lista longa de seções).
 * Motorista: Chamadas, Voz e mapa, Recebimento, Veículo e documentos.
 * Passageiro: Voz e mapa, Notificações e sons, Privacidade e acessibilidade.
 * Nada some: as opções só mudaram de lugar — inclusive "Buscar atualização"
 * e "Restaurar configurações", que ficam abaixo dos grupos.
 */
export default function Config() {
  const s = useSettings();
  const upd = updateInfo();
  const isDriver = useAuth().profile?.role === 'driver';
  const [voices, setVoices] = useState<VoiceOption[]>([]);

  useEffect(() => {
    Speech.getAvailableVoicesAsync()
      .then((list) => {
        const pt = list.filter((v) => /^pt[-_]BR/i.test(v.language));
        setVoices(pt.map((v, i) => ({ id: v.identifier, label: voiceLabel(v, i) })));
      })
      .catch(() => setVoices([]));
  }, []);

  const test = () => speak('Em 200 metros, vire à direita. Semáforo à frente.', { force: true });

  return (
    <ScrollView
      contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
      style={{ backgroundColor: colors.surface }}
      keyboardShouldPersistTaps="handled">
      {isDriver ? (
        <>
          <AccordionGroup icon="call-outline" title="Chamadas" subtitle="Tipos de corrida, dinheiro e meu destino">
            <CallPreferences embedded />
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
            {[{ id: '', label: 'Padrão do celular' }, ...voices].map((v, i, arr) => {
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
                  <T style={{ flex: 1, fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 15 }}>{v.label}</T>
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
            <ChoiceGrid
              value={s.mapType}
              onChange={(k) => updateSettings({ mapType: k })}
              options={[
                { key: 'velo', label: 'VELO', icon: 'map-outline', swatch: '#EEF2F5', hint: 'Claro e limpo' },
                { key: 'noite', label: 'Noite', icon: 'moon', swatch: '#1D2430', hint: 'Escuro, cansa menos a vista' },
                { key: 'padrao', label: 'Colorido', icon: 'navigate-outline', swatch: '#FFFFFF', hint: 'Com lojas e pontos' },
              ]}
            />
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

          <AccordionGroup icon="wallet-outline" title="Recebimento" subtitle="Chave Pix, ganhos e acerto semanal">
            <MenuRow icon="qr-code-outline" title="Chave Pix para receber" subtitle="Corridas em Pix caem direto na sua conta" onPress={() => router.push('/pix')} />
            <MenuRow icon="wallet-outline" title="Ganhos e acerto semanal" subtitle="Hoje, semana e Giro-Back" onPress={() => router.push('/ganhos')} />
            <MenuRow icon="receipt-outline" title="Acerto com a VELO" subtitle="Quanto falta acertar e Pix para pagar" onPress={() => router.push('/acerto')} />
            <GroupLabel>Painel de ganhos</GroupLabel>
            {EARNINGS_CARDS.map((c, i) => {
              const on = s.earningsCards.includes(c.key);
              return (
                <ToggleRow
                  key={c.key}
                  icon={c.key === 'rating' ? 'star-outline' : c.key === 'giro' ? 'repeat-outline' : 'wallet-outline'}
                  title={c.title}
                  subtitle={c.subtitle}
                  value={on}
                  last={i === EARNINGS_CARDS.length - 1}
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

          <AccordionGroup icon="car-sport-outline" title="Veículo e documentos" subtitle="Veículo, CNH e documentos">
            <MenuRow
              icon="car-sport-outline"
              title="Veículo"
              subtitle="Cadastrar ou trocar veículo"
              onPress={() => router.push('/veiculo')}
            />
            <MenuRow
              icon="folder-open-outline"
              title="Documentos"
              subtitle="CNH e documentos do veículo"
              onPress={() => router.push('/documentos')}
              last
            />
          </AccordionGroup>
        </>
      ) : (
        <PassengerConfigGroups />
      )}

      <MenuSection title="SOBRE O APP">
        <MenuRow
          icon="cloud-download-outline"
          title="Buscar atualização"
          subtitle={`Versão ${VERSAO} · pacote ${PACOTE}${upd.date ? ` · atualizado em ${upd.date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ' · versão do APK'}`}
          last
          onPress={async () => {
            const r = await applyUpdateNow();
            if (r === 'atualizado') Alert.alert('Tudo certo', `Você já está na última versão (pacote ${PACOTE}).`);
            else if (r === 'indisponivel') Alert.alert('Atualização', 'Atualização automática indisponível nesta versão do app.');
            else if (r === 'baixado') Alert.alert('Atualização baixada', 'Feche o app por completo e abra de novo para usar a versão nova.');
            else Alert.alert('Não foi possível atualizar', r);
          }}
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
    </ScrollView>
  );
}
