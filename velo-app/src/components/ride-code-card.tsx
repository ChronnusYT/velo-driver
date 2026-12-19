import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Icon, Row, T, colors, fonts } from './ui';

/**
 * Passageira: mostra o código de embarque para informar ao motorista
 * (Velo 32). O código só aparece enquanto a corrida está aceita ou
 * aguardando embarque; depois que a viagem começa, some da tela.
 */
export function RideCodeCard({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      // carregado só aqui: um APK sem o módulo nativo não fecha ao receber a atualização
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      await Clipboard.setStringAsync(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // sem área de transferência: abre o compartilhar do Android com o código
      await Share.share({ message: `Meu código de embarque VELO é ${code}.` });
    }
  }

  return (
    <Card style={{ gap: 10, borderColor: colors.brand }}>
      <Row gap={10} style={{ alignItems: 'center' }}>
        <Icon name="shield-checkmark-outline" size={22} color={colors.brand} />
        <View style={{ flex: 1 }}>
          <T v="strong">Código de embarque</T>
          <T v="caption">Informe este código ao motorista ao entrar no carro.</T>
        </View>
      </Row>
      <Text style={styles.code} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {code}
      </Text>
      <Button
        title={copied ? 'Código copiado!' : 'Copiar código'}
        icon={copied ? 'checkmark' : 'copy-outline'}
        variant="secondary"
        size="md"
        onPress={copy}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  code: {
    fontFamily: fonts.display,
    fontSize: 30,
    letterSpacing: 6,
    textAlign: 'center',
    color: colors.text,
  },
});
