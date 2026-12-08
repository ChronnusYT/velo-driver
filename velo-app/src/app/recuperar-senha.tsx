import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, View } from 'react-native';

import { Button, Icon, Input, Row, T, colors } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';

/**
 * Esqueci minha senha: a VELO manda um código de 6 números por e-mail; com ele o
 * usuário cria uma senha nova sem sair do app (sem link para abrir no navegador).
 */
export default function RecuperarSenha() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    const e = email.trim().toLowerCase();
    if (!e.includes('@')) return Alert.alert('E-mail', 'Digite o e-mail da sua conta.');
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(e);
    setBusy(false);
    if (error) return Alert.alert('Não foi possível enviar', errorMessage(error));
    setStep('code');
    Alert.alert('Código enviado', `Se existir uma conta com ${e}, chega em instantes um e-mail com o código de 6 números. Olhe também a caixa de spam.`);
  }

  async function savePassword() {
    if (code.replace(/\D/g, '').length < 6) return Alert.alert('Código', 'Digite o código de 6 números do e-mail.');
    if (pass.length < 6) return Alert.alert('Senha', 'A senha nova precisa ter pelo menos 6 caracteres.');
    if (pass !== pass2) return Alert.alert('Senha', 'As duas senhas não são iguais.');
    setBusy(true);
    const v = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\D/g, ''), type: 'recovery' });
    if (v.error) {
      setBusy(false);
      return Alert.alert('Código inválido', 'O código está errado ou venceu. Peça um novo.');
    }
    const u = await supabase.auth.updateUser({ password: pass });
    setBusy(false);
    if (u.error) return Alert.alert('Não foi possível salvar', errorMessage(u.error));
    Alert.alert('Senha nova salva', 'Pronto! Você já está conectado.', [{ text: 'Continuar', onPress: () => router.replace('/') }]);
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding">
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <Row gap={12} style={{ backgroundColor: colors.surface, borderRadius: 16, padding: 14 }}>
          <Icon name="key-outline" size={24} color={colors.brand} />
          <T v="caption" style={{ flex: 1 }}>
            {step === 'email'
              ? 'Digite o e-mail da sua conta. Vamos mandar um código de 6 números para você criar uma senha nova.'
              : `Digite o código que chegou em ${email.trim()} e escolha a senha nova.`}
          </T>
        </Row>

        {step === 'email' ? (
          <>
            <Input label="E-mail" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="voce@email.com" />
            <Button title="Enviar código" icon="send-outline" loading={busy} onPress={sendCode} />
          </>
        ) : (
          <>
            <Input label="Código do e-mail" icon="keypad-outline" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" placeholder="000000" maxLength={8} />
            <Input label="Senha nova" icon="lock-closed-outline" secure value={pass} onChangeText={setPass} autoComplete="new-password" placeholder="Mínimo 6 caracteres" />
            <Input label="Repita a senha nova" icon="lock-closed-outline" secure value={pass2} onChangeText={setPass2} autoComplete="new-password" placeholder="Igual à de cima" />
            <Button title="Salvar senha nova" icon="checkmark" loading={busy} onPress={savePassword} />
            <View style={{ alignItems: 'center' }}>
              <Button title="Não chegou? Enviar de novo" variant="ghost" size="md" onPress={sendCode} disabled={busy} />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
