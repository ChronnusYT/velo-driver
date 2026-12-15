import { Linking, View } from 'react-native';

import { AccordionGroup, GroupLabel } from './accordion';
import { MapStylePicker } from './map-style-picker';
import { MenuRow, ToggleRow } from './menu-list';
import { T } from './ui';
import { updateSettings, useSettings } from '@/lib/settings';

/**
 * Preferências do passageiro na tela Configuração (config.tsx).
 * Pacote 40: Conta, Ajuda e Pagamento saíram daqui (ficam uma vez só:
 * Conta/Ajuda na Configuração, Pagamento e Velo Coin no Menu).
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
      <AccordionGroup icon="map-outline" title="Voz e mapa" subtitle="Estilo do mapa e trânsito">
        <GroupLabel>Mapa</GroupLabel>
        <MapStylePicker value={s.mapType} onChange={(k) => updateSettings({ mapType: k })} />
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
