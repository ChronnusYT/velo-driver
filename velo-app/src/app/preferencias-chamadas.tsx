import { View } from 'react-native';

import { CallPreferences } from '@/components/call-preferences';
import { colors } from '@/components/ui';

/**
 * Preferências de chamadas (tela própria, rota /preferencias-chamadas).
 * O conteúdo vive em CallPreferences e também aparece dentro de
 * Configuração › Chamadas; aqui é só a tela cheia.
 */
export default function PreferenciasChamadas() {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <CallPreferences />
    </View>
  );
}
