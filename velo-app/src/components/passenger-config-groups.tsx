import { router } from 'expo-router';
import { Linking, View } from 'react-native';

import { AccordionGroup, GroupLabel } from './accordion';
import { ChoiceGrid, MenuRow, ToggleRow } from './menu-list';
import { T } from './ui';
import { updateSettings, useSettings } from '@/lib/settings';

/**
 * Grupos de Configuração do passageiro, usados no menu (conta.tsx) e na
 * tela Configuração (config.tsx) — um só lugar, para não divergirem.
 *
 * O app não tem, hoje, ajustes de som de notificação nem de privacidade
 * além dos abaixo — por isso esses grupos trazem o que existe de fato
 * (mapa, vibração, avisos e informações), sem interruptor falso:
 * - Voz e mapa: estilo do mapa e trânsito (indisponível no mapa VELO).
 * - Notificações e sons: vibrar com avisos da corrida (ligado ao aviso de
 *   perto do destino), aviso de que os avisos por push ficam ligados e
 *   atalho para os ajustes do celular.
 * - Privacidade e acessibilidade: telefone protegido e uso da localização.
 * Ajustes novos (ex.: ocultar o telefone) entram aqui quando existirem.
 */
export function PassengerConfigGroups() {
  const s = useSettings();

  return (
    <>
      <AccordionGroup icon="person-circle-outline" title="Conta" subtitle="Perfil, pagamento, Velo Coin e segurança">
        <MenuRow icon="person-outline" title="Meu perfil" subtitle="Nome, foto e dados da conta" onPress={() => router.push('/perfil')} />
        <MenuRow icon="card-outline" title="Pagamento" subtitle="Pix direto ou dinheiro" onPress={() => router.push('/pix')} />
        <MenuRow icon="logo-bitcoin" title="Velo Coin" subtitle="Ganhe pontos e pague corridas com eles" onPress={() => router.push('/velocash')} />
        <MenuRow icon="shield-checkmark-outline" title="Segurança" subtitle="PIN, SOS e contatos de confiança" onPress={() => router.push('/seguranca')} />
        <MenuRow icon="chatbubbles-outline" title="Suporte" subtitle="Fale com a VELO" onPress={() => router.push('/suporte')} />
        <MenuRow icon="document-text-outline" title="Termos de uso" subtitle="Termos e privacidade" onPress={() => router.push('/termos')} last />
      </AccordionGroup>

      <AccordionGroup icon="map-outline" title="Voz e mapa" subtitle="Estilo do mapa e trânsito">
        <GroupLabel>Mapa</GroupLabel>
        <ChoiceGrid
          value={s.mapType}
          onChange={(k) => updateSettings({ mapType: k })}
          options={[
            { key: 'auto', label: 'Automático', icon: 'contrast-outline', swatch: '#8FA0C2', hint: 'Claro de dia, noturno das 18h às 6h' },
            { key: 'velo', label: 'Claro', icon: 'sunny-outline', swatch: '#EEF2F5', hint: 'Sempre claro e limpo' },
            { key: 'noite', label: 'Noturno', icon: 'moon', swatch: '#45516E', hint: 'Azulado, cansa menos a vista' },
            { key: 'padrao', label: 'Colorido', icon: 'navigate-outline', swatch: '#FFFFFF', hint: 'Com lojas e pontos' },
          ]}
        />
        <MenuRow
          icon="car-outline"
          title="Trânsito no mapa"
          subtitle="Indisponível no mapa VELO (o MapLibre não mostra trânsito)"
          last
        />
        <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
          <T v="caption" style={{ fontSize: 11, textAlign: 'center' }}>
            Créditos do mapa: © OpenFreeMap · © OpenMapTiles · © colaboradores do OpenStreetMap
          </T>
        </View>
      </AccordionGroup>

      <AccordionGroup icon="notifications-outline" title="Notificações e sons" subtitle="Avisos da corrida e vibração">
        <ToggleRow
          icon="phone-portrait-outline"
          title="Vibrar com avisos da corrida"
          subtitle="Vibra quando estiver perto do destino"
          value={s.vibrate}
          onChange={(v) => updateSettings({ vibrate: v })}
        />
        <MenuRow
          icon="notifications-outline"
          title="Avisos da corrida"
          subtitle="O app avisa quando o motorista aceita sua corrida e quando ele chega."
        />
        <MenuRow
          icon="settings-outline"
          title="Ajustes de notificação do celular"
          subtitle="Som e permissão de avisos"
          onPress={() => Linking.openSettings()}
          last
        />
      </AccordionGroup>

      <AccordionGroup icon="shield-checkmark-outline" title="Privacidade e acessibilidade" subtitle="Seu telefone fica protegido">
        <MenuRow
          icon="lock-closed-outline"
          title="Seu telefone fica protegido"
          subtitle="Você conversa com o motorista pelo chat da corrida, sem expor o número."
        />
        <MenuRow
          icon="location-outline"
          title="Localização"
          subtitle="Usada para marcar o embarque e mostrar sua posição no mapa."
          last
        />
      </AccordionGroup>
    </>
  );
}
