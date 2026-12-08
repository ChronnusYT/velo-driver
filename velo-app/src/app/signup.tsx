import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import {
  Button,
  Card,
  Checkbox,
  Icon,
  Input,
  Row,
  Screen,
  Segmented,
  T,
  colors,
  fonts,
} from "@/components/ui";
import { translateAuthError } from "@/lib/auth-errors";
import { errorMessage, supabase } from "@/lib/supabase";
import { TERMS_VERSION } from "@/lib/terms";

type Role = "passenger" | "driver";

export default function Signup() {
  const params = useLocalSearchParams<{ role?: string }>();
  const [role, setRole] = useState<Role>(
    params.role === "driver" ? "driver" : "passenger",
  );
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSignup() {
    const digits = phone.replace(/\D/g, "");
    if (fullName.trim().length < 3)
      return Alert.alert("Informe seu nome completo.");
    if (digits.length < 10) return Alert.alert("Informe um celular com DDD.");
    if (!email.includes("@")) return Alert.alert("Informe um e-mail válido.");
    if (password.length < 6)
      return Alert.alert("A senha precisa ter pelo menos 6 caracteres.");
    if (!accepted)
      return Alert.alert(
        "Aceite os Termos de Uso e a Política de Privacidade.",
      );

    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          phone: digits,
          role,
          terms_version: TERMS_VERSION,
        },
      },
    });
    setBusy(false);

    if (error)
      return Alert.alert(
        "Não foi possível cadastrar",
        translateAuthError(errorMessage(error)),
      );
    if (!data.session) {
      Alert.alert(
        "Confirme seu e-mail",
        "Enviamos um link de confirmação. Depois é só fazer login.",
      );
      router.replace("/login");
      return;
    }
    router.replace("/");
  }

  return (
    <Screen edges={["bottom"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ gap: 6 }}>
            <T v="title">
              {role === "driver" ? "Dirija com a VELO" : "Bem-vindo à VELO"}
            </T>
            <T v="caption" style={{ fontSize: 15 }}>
              {role === "driver"
                ? "Cadastre-se, envie seus documentos e comece a rodar depois da aprovação."
                : "Crie sua conta em menos de um minuto."}
            </T>
          </View>

          <Segmented<Role>
            value={role}
            onChange={setRole}
            options={[
              { key: "passenger", label: "Passageiro", icon: "person-outline" },
              { key: "driver", label: "Motorista", icon: "car-sport-outline" },
            ]}
          />

          {role === "driver" && (
            <Card
              style={{
                flexDirection: "row",
                gap: 12,
                alignItems: "flex-start",
                padding: 14,
              }}
            >
              <Icon
                name="shield-checkmark-outline"
                size={22}
                color={colors.brand}
              />
              <T v="caption" style={{ flex: 1 }}>
                Depois do cadastro você informa CNH (com EAR) e veículo. A
                equipe VELO confere tudo antes de liberar as corridas.
              </T>
            </Card>
          )}

          <Input
            label="Nome completo"
            icon="person-outline"
            value={fullName}
            onChangeText={setFullName}
            autoComplete="name"
          />
          <Input
            label="Celular com DDD"
            icon="call-outline"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            placeholder="84 99999-0000"
            autoComplete="tel"
          />
          <Input
            label="E-mail"
            icon="mail-outline"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
          />
          <Input
            label="Senha"
            icon="lock-closed-outline"
            secure
            value={password}
            onChangeText={setPassword}
            placeholder="Mínimo 6 caracteres"
            autoComplete="new-password"
          />

          <Checkbox checked={accepted} onChange={setAccepted}>
            <T v="caption">
              Li e aceito os{" "}
              <Text
                style={styles.link}
                onPress={() => router.push("/termos")}
                accessibilityRole="link"
              >
                Termos de Uso
              </Text>{" "}
              e a{" "}
              <Text
                style={styles.link}
                onPress={() =>
                  router.push({
                    pathname: "/termos",
                    params: { aba: "privacidade" },
                  })
                }
                accessibilityRole="link"
              >
                Política de Privacidade
              </Text>
              .
            </T>
          </Checkbox>

          <Button
            title="Criar conta"
            icon="checkmark"
            onPress={handleSignup}
            loading={busy}
            style={{ marginTop: 4 }}
          />

          <Row style={{ justifyContent: "center" }}>
            <T v="caption">Já tem conta?</T>
            <Button
              title="Entrar"
              variant="ghost"
              size="md"
              onPress={() => router.replace("/login")}
            />
          </Row>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  link: {
    color: colors.brand,
    fontFamily: fonts.semibold,
    textDecorationLine: "underline",
  },
});
