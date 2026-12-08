import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Icon, Input, T, colors, fonts, radius } from './ui';

export type CancelReason = { key: string; label: string; hint?: string };

export const DRIVER_REASONS: CancelReason[] = [
  { key: 'passageiro_nao_apareceu', label: 'Passageiro não apareceu', hint: 'Só depois de marcar “Cheguei ao local”. A corrida é encerrada.' },
  { key: 'Endereço de embarque errado', label: 'Endereço de embarque errado' },
  { key: 'Problema no carro', label: 'Problema no carro' },
  { key: 'Passageiro pediu para cancelar', label: 'Passageiro pediu para cancelar' },
  { key: 'Não me sinto seguro', label: 'Não me sinto seguro' },
];

export const PASSENGER_REASONS: CancelReason[] = [
  { key: 'Motorista demorando', label: 'O motorista está demorando' },
  { key: 'Mudei de planos', label: 'Mudei de planos' },
  { key: 'Pedi por engano', label: 'Pedi por engano' },
  { key: 'Motorista pediu para cancelar', label: 'O motorista pediu para cancelar' },
  { key: 'Endereço errado', label: 'Coloquei o endereço errado' },
];

/** Folha de cancelamento com motivo, como na Uber/99. */
export function CancelSheet({
  visible,
  title,
  warning,
  reasons,
  busy,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  warning?: string;
  reasons: CancelReason[];
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [pick, setPick] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const isOther = pick === '__outro';
  const reason = isOther ? other.trim() : pick;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Fechar" />
      <KeyboardAvoidingView behavior="padding">
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.handle} />
          <T v="h2">{title}</T>
          {warning && (
            <T v="caption" style={{ fontSize: 13 }}>
              {warning}
            </T>
          )}
          <View style={{ gap: 6 }}>
            {[...reasons, { key: '__outro', label: 'Outro motivo' }].map((r) => {
              const on = pick === r.key;
              return (
                <Pressable
                  key={r.key}
                  onPress={() => setPick(r.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.opt, on && styles.optOn]}>
                  <Icon name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.ink : '#9AA3AF'} />
                  <View style={{ flex: 1 }}>
                    <T style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 15 }}>{r.label}</T>
                    {'hint' in r && r.hint ? (
                      <T v="caption" style={{ fontSize: 12 }}>
                        {r.hint}
                      </T>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {isOther && <Input value={other} onChangeText={setOther} placeholder="Conte rapidamente o motivo" maxLength={200} />}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Voltar" variant="ghost" size="md" style={{ flex: 1 }} onPress={onClose} />
            <Button
              title="Cancelar corrida"
              variant="danger"
              size="md"
              style={{ flex: 1.4 }}
              loading={busy}
              disabled={!reason}
              onPress={() => reason && onConfirm(reason)}
            />
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(17,20,24,0.45)' },
  sheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: 20,
    gap: 14,
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border },
  opt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optOn: { borderColor: colors.ink, backgroundColor: colors.surface },
});
