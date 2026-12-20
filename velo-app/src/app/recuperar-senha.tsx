import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, View } from 'react-native';

import { Button, Card, Icon, Input, Row, Screen, T, colors, fonts } from '@/components/ui';
import { errorMessage, settle, supabase } from '@/lib/supabase';

/**
 * Esqueci minha senha — visual do Pacote 36: fluxo em 3 etapas, como no
 * protótipo (1 E-mail → 2 Código → 3 Senha nova).
 * O canal continua sendo o E-MAIL (código de 6 números): não há SMS —
 * SMS exigiria provedor e backend, e não foi inventado aqui (ver guia).
 * A verificação do código e a troca da senha são dois passos separados
 * (antes eram juntos): o código é validado na etapa 2 e a senha nova é
 * salva na etapa 3, com a mesma sessão de recuperação do Supabase.
 */
type Step = 'email' | 'code' | 'password';

const STEP_LABELS = ['E-mail', 'Código', 'Senha nova'];

function Stepper({ current }: { current: number }) {
  return (
    <View accessibilityLabel={`Etapa ${current} de 3: ${STEP_LABELS[current - 1]}`}>
      <Row gap={0} style={{ justifyContent: 'space-between' }}>
        {STEP_LABELS.map((label, i) => {
          const n = i + 1;
          const done = n < current;
          const on = n === current;
          return (
            <View key={label} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: on ? colors.cta : done ? colors.brand : colors.darkSurface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {done ? (
                  <Icon name="checkmark" size={18} color="#FFFFFF" />
                ) : (
                  <T style={{ color: on ? colors.ctaText : colors.darkMuted, fontFamily: fonts.bold, fontSize: 14 }}>{n}</T>
                )}
              </View>
              <T
                style={{
                  fontSize: 12,
                  fontFamily: on ? fonts.semibold : fonts.medium,
                  color: on ? '#FFFFFF' : colors.darkMuted,
                  textAlign: 'center',
                }}>
                {label}
              </T>
            </View>
          );
        })}
      </Row>
    </View>
  );
}

export default function RecuperarSenha() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [step, setStep] = useState<Step>('email');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);

  const stepNumber: Record<Step, number> = { email: 1, code: 2, password: 3 };

  async function sendCode() {
    const e = email.trim().toLowerCase();
    if (!e.includes('@')) return Alert.alert('E-mail', 'Digite o e-mail da sua conta.');
    setBusy(true);
    const { error } = await settle(supabase.auth.resetPasswordForEmail(e));
    setBusy(false);
    if (error) return Alert.alert('Não foi possível enviar', errorMessage(error));
    setStep('code');
    Alert.alert('Código enviado', `Se existir uma conta com ${e}, chega em instantes um e-mail com o código de 6 números. Olhe também a caixa de spam.`);
  }

  async function verifyCode() {
    const token = code.replace(/\D/g, '');
    if (token.length < 6) return Alert.alert('Código', 'Digite o código de 6 números do e-mail.');
    setBusy(true);
    const v = await settle(supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'recovery' }));
    setBusy(false);
    if (v.error) return Alert.alert('Código inválido', 'O código está errado ou venceu. Peça um novo.');
    setStep('password');
  }

  async function savePassword() {
    if (pass.length < 6) return Alert.alert('Senha', 'A senha nova precisa ter pelo menos 6 caracteres.');
    if (pass !== pass2) return Alert.alert('Senha', 'As duas senhas não são iguais.');
    setBusy(true);
    const u = await settle(supabase.auth.updateUser({ password: pass }));
    setBusy(false);
    if (u.error) return Alert.alert('Não foi possível salvar', errorMessage(u.error));
    Alert.alert('Senha nova salva', 'Pronto! Você já está conectado.', [{ text: 'Continuar', onPress: () => router.replace('/') }]);
  }

  return (
    <Screen edges={['bottom']} variant="navy">
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 16, gap: 20 }} keyboardShouldPersistTaps="handled">
        <Stepper current={stepNumber[step]} />

        <Card style={{ gap: 16 }}>

        <Row gap={12} style={{ backgroundColor: colors.surface, borderRadius: 16, padding: 14 }}>
          <Icon name="key-outline" size={24} color={colors.brand} />
          <T v="caption" style={{ flex: 1 }}>
            {step === 'email'
              ? 'Digite o e-mail da sua conta. Vamos mandar um código de 6 números para você criar uma senha nova.'
              : step === 'code'
                ? `Digite o código que chegou em ${email.trim()}.`
                : 'Código confirmado. Agora escolha a senha nova.'}
          </T>
        </Row>

        {step === 'email' && (
          <>
            <Input label="E-mail" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="voce@email.com" />
            <Button title="Enviar código" icon="send-outline" loading={busy} onPress={sendCode} />
          </>
        )}

        {step === 'code' && (
          <>
            <Input label="Código do e-mail" icon="keypad-outline" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" placeholder="000000" maxLength={8} />
            <Button title="Confirmar código" icon="checkmark" loading={busy} onPress={verifyCode} />
            <View style={{ alignItems: 'center' }}>
              <Button title="Não chegou? Enviar de novo" variant="ghost" size="md" onPress={sendCode} disabled={busy} />
            </View>
            {/* Pacote 62 (B14): se o e-mail vier com link em vez de código, o modelo
                de e-mail do servidor está errado — o passageiro tem uma saída */}
            <T v="caption" style={{ textAlign: 'center', fontSize: 12 }}>
              O e-mail trouxe um link em vez de um código de 6 números? Fale com a VELO em Configuração › Fale com a VELO.
            </T>
          </>
        )}

        {step === 'password' && (
          <>
            <Input label="Senha nova" icon="lock-closed-outline" secure value={pass} onChangeText={setPass} autoComplete="new-password" placeholder="Mínimo 6 caracteres" />
            <Input label="Repita a senha nova" icon="lock-closed-outline" secure value={pass2} onChangeText={setPass2} autoComplete="new-password" placeholder="Igual à de cima" />
            <Button title="Salvar senha nova" icon="checkmark" loading={busy} onPress={savePassword} />
          </>
        )}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
    </Screen>
  );
}
