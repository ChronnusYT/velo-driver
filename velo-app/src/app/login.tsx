import { router } from "expo-router";
import { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  View,
} from "react-native";

import {
  Badge,
  Button,
  Card,
  Icon,
  Input,
  Logo,
  Row,
  Screen,
  T,
  colors,
} from "@/components/ui";
import { translateAuthError } from "@/lib/auth-errors";
import { errorMessage, settle, supabase } from "@/lib/supabase";

/**
 * Login — visual do Pacote 36 (Sistema de Design e Fluxo).
 * O que mudou é só o visual: a autenticação continua por e-mail + senha
 * (Supabase Auth). NÃO há login por CPF/celular nem biometria — isso
 * exigiria mudança no backend e não foi inventado aqui (ver guia).
 */
export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleLogin() {
    if (!email.includes("@") || password.length < 6) {
      Alert.alert(
        "Dados incompletos",
        "Informe um e-mail válido e a senha (mínimo 6 caracteres).",
      );
      return;
    }
    setBusy(true);
    const { error } = await settle(supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    }));
    setBusy(false);
    if (error) {
      Alert.alert(
        "Não foi possível entrar",
        translateAuthError(errorMessage(error)),
      );
      return;
    }
    router.replace("/");
  }

  return (
    <Screen variant="navy">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, padding: 16, gap: 20 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ marginTop: 24, gap: 16 }}>
            <Logo height={48} light />
            <View style={{ gap: 8 }}>
              <T v="display">Sua corrida,{"\n"}do jeito certo.</T>
              <T v="caption" style={{ fontSize: 15 }}>
                Motoristas da sua cidade, preço justo e suporte de gente de
                verdade.
              </T>
            </View>
            <Row gap={8} style={{ flexWrap: "wrap" }}>
              <Badge label="Preço antes de pedir" tone="brand" icon="pricetag-outline" />
              <Badge label="Pix ou dinheiro" tone="neutral" icon="wallet-outline" />
              <Badge label="Ganhe Velo Coin" tone="cta" icon="gift-outline" />
            </Row>
          </View>

          <Card style={{ gap: 14 }}>
            <T v="h2">Entrar na sua conta</T>
            <Input
              label="E-mail"
              icon="mail-outline"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              placeholder="voce@email.com"
            />
            <Input
              label="Senha"
              icon="lock-closed-outline"
              secure
              value={password}
              onChangeText={setPassword}
              autoComplete="password"
              placeholder="Sua senha"
              returnKeyType="go"
              onSubmitEditing={handleLogin}
            />
            <Button
              title="Entrar"
              icon="arrow-forward"
              onPress={handleLogin}
              loading={busy}
              style={{ marginTop: 6 }}
            />
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push({ pathname: "/recuperar-senha", params: { email: email.trim() } })}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, alignSelf: "center", minHeight: 44, justifyContent: "center" })}
            >
              <T v="strong" style={{ color: colors.brand }}>Esqueci minha senha</T>
            </Pressable>
          </Card>

          <View style={{ marginTop: "auto", gap: 12 }}>
            <Button
              title="Criar conta de passageiro"
              variant="secondary"
              onPress={() => router.push("/signup")}
            />
            <Pressable
              accessibilityRole="link"
              onPress={() =>
                router.push({ pathname: "/signup", params: { role: "driver" } })
              }
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Row style={{ justifyContent: "center", minHeight: 44 }}>
                <Icon name="car-sport-outline" size={18} color={colors.cta} />
                <T v="strong" style={{ color: colors.cta }}>
                  Quero dirigir com a VELO
                </T>
              </Row>
            </Pressable>
            <T v="caption" style={{ textAlign: "center", fontSize: 12 }}>
              Ao entrar, você concorda com os Termos de Uso da VELO.
            </T>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
