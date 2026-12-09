import { useState } from 'react';
import { Modal, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, T, colors, fonts, radius } from './ui';

/**
 * Motorista: informa o código de 4 dígitos da passageira antes de iniciar
 * a corrida (Velo 32). Sem o código, a corrida não sai de "aguardando
 * embarque" para "em viagem".
 */
export function RideCodeModal({
  visible,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (code: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const valid = code.replace(/\D/g, '').length === 4;

  function close() {
    setCode('');
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.box}>
          <View style={styles.badge}>
            <Icon name="shield-checkmark-outline" size={30} color={colors.brand} />
          </View>
          <T v="title" style={{ textAlign: 'center' }}>
            Código da passageira
          </T>
          <T v="caption" style={{ textAlign: 'center' }}>
            Peça à passageira o código de 4 dígitos que aparece na tela dela.
            Sem ele, a corrida não pode começar.
          </T>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad"
            maxLength={4}
            placeholder="0000"
            placeholderTextColor="#8A93A0"
            style={styles.input}
            autoFocus
            accessibilityLabel="Código de verificação de 4 dígitos"
          />
          {error ? <T style={styles.error}>{error}</T> : null}
          <Button
            title={busy ? 'Confirmando…' : 'Confirmar embarque'}
            icon="checkmark"
            onPress={() => valid && onConfirm(code)}
            disabled={!valid || busy}
          />
          <Button title="Voltar" variant="ghost" size="md" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 20, 24, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  box: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.bg,
    borderRadius: radius.lg,
    padding: 20,
    gap: 12,
  },
  badge: {
    alignSelf: 'center',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  input: {
    fontFamily: fonts.display,
    fontSize: 34,
    letterSpacing: 10,
    textAlign: 'center',
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.brand,
    borderRadius: radius.md,
    paddingVertical: 12,
  },
  error: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 18,
    color: colors.danger,
    textAlign: 'center',
  },
});
