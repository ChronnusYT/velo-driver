import { useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';

import { Button, Icon, Row, T, colors, fonts, radius } from './ui';
import { maskPixKey, money } from '@/lib/format';
import { pixCopiaECola, pixTypeLabel, type PixKey } from '@/lib/pix';

/**
 * Passageiro: pagar a corrida em Pix direto para o motorista.
 * Gera o "Pix copia e cola" com o valor da corrida; o passageiro cola no app do banco.
 */
export function PixPayCard({ pix, amountCents, driverName }: { pix: PixKey | null | undefined; amountCents: number; driverName: string }) {
  const [copied, setCopied] = useState<'code' | 'key' | null>(null);

  if (!pix?.key) {
    return (
      <View style={[styles.card, { borderColor: colors.border }]}>
        <Row gap={10}>
          <Icon name="qr-code-outline" size={22} color={colors.text} />
          <T v="caption" style={{ flex: 1 }}>
            Pagamento em Pix: peça a chave ao motorista no fim da corrida. Valor: {money(amountCents)}.
          </T>
        </Row>
      </View>
    );
  }

  const code = pixCopiaECola({ key: pix.key, name: pix.name || driverName, amountCents });
  const copy = async (what: 'code' | 'key') => {
    const text = what === 'code' ? code : pix.key;
    try {
      // carregado só aqui: um APK sem o módulo nativo não fecha ao receber a atualização
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      await Clipboard.setStringAsync(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2500);
    } catch {
      // sem área de transferência: abre o compartilhar do Android com o código
      await Share.share({ message: text });
    }
  };

  return (
    <View style={styles.card}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={8}>
          <Icon name="qr-code-outline" size={22} color={colors.brand} />
          <T v="strong">Pagar com Pix</T>
        </Row>
        <T style={styles.amount}>{money(amountCents)}</T>
      </Row>
      <T v="caption">
        Copie o código, abra o app do seu banco em Pix → Copia e cola, e pague. O dinheiro vai direto para {pix.name || driverName}.
      </T>
      <Button
        title={copied === 'code' ? 'Código copiado!' : 'Copiar código Pix'}
        icon={copied === 'code' ? 'checkmark' : 'copy-outline'}
        variant="brand"
        onPress={() => copy('code')}
      />
      <Pressable onPress={() => copy('key')} accessibilityRole="button" accessibilityLabel="Copiar só a chave Pix" style={styles.keyRow}>
        <T v="caption" style={{ flex: 1 }} numberOfLines={1}>
          {pixTypeLabel[pix.type]}: {maskPixKey(pix.key, pix.type)}
        </T>
        <T style={{ color: colors.brand, fontFamily: fonts.semibold, fontSize: 13 }}>{copied === 'key' ? 'Copiada' : 'Copiar chave'}</T>
      </Pressable>
      <T v="caption" style={{ fontSize: 12 }}>
        A chave aparece mascarada por segurança — o botão copia o valor certo para o pagamento.
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.brand, padding: 14, gap: 12 },
  amount: { fontFamily: fonts.display, fontSize: 20, color: colors.text },
  keyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 },
});
