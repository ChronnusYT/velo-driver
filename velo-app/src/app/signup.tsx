import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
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
import { errorMessage, settle, supabase } from "@/lib/supabase";
import { formatCnpj, isValidCnpj, onlyDigits, type PersonType } from "@/lib/cnpj";
import { TERMS_VERSION } from "@/lib/terms";

type Role = "passenger" | "driver";

/**
 * Cadastro — visual do Pacote 36: mostra em que etapa o usuário está.
 * Passageiro: 2 passos (1 Dados → 2 Pronto, a conta já fica ativa).
 * Motorista: 3 passos (1 Cadastro → 2 Documentos → 3 Aprovação).
 * As etapas 2 e 3 do motorista acontecem depois, nas telas de documentos
 * e de análise (CNH com EAR, CRLV e selfie diária) — aqui só o cadastro.
 * Pacote 44: a escolha PF ou MEI é etapa obrigatória do cadastro do
 * motorista (sem pré-marcação): MEI pede CNPJ válido + razão social,
 * PF não pede CNPJ. A escolha fica gravada e o painel enxerga na aprovação.
 */
function Stepper({ labels, current }: { labels: string[]; current: number }) {
  return (
    <View accessibilityLabel={`Etapa ${current} de ${labels.length}: ${labels[current - 1]}`}>
      <Row gap={0} style={{ justifyContent: "space-between" }}>
        {labels.map((label, i) => {
          const n = i + 1;
          const on = n === current;
          return (
            <View key={label} style={{ flex: 1, alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: on ? colors.cta : colors.darkSurface,
                  alignItems: "center",
                  justifyContent: "center",
                }}>
                <T style={{ color: on ? colors.ctaText : colors.darkMuted, fontFamily: fonts.bold, fontSize: 14 }}>{n}</T>
              </View>
              <T
                style={{
                  fontSize: 12,
                  fontFamily: on ? fonts.semibold : fonts.medium,
                  color: on ? '#FFFFFF' : colors.darkMuted,
                  textAlign: "center",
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
  // motorista parceiro: Pessoa Física ou MEI — escolha obrigatória no
  // cadastro (Pacote 44), sem pré-marcação: null = ainda não escolheu
  const [personType, setPersonType] = useState<PersonType | null>(null);
  const [cnpj, setCnpj] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSignup() {
    const digits = phone.replace(/\D/g, "");
    if (fullName.trim().length < 3)
      return Alert.alert("Informe seu nome completo.");
    if (digits.length < 10) return Alert.alert("Informe um celular com DDD.");
    if (!email.includes("@")) return Alert.alert("Informe um e-mail válido.");
    if (password.length < 6)
      return Alert.alert("A senha precisa ter pelo menos 6 caracteres.");
    if (role === "driver" && !personType)
      return Alert.alert(
        "Como você vai dirigir?",
        "Escolha Pessoa Física ou MEI para concluir o cadastro de motorista.",
      );
    if (role === "driver" && personType === "mei") {
      if (!isValidCnpj(cnpj)) return Alert.alert("CNPJ inválido", "Confira os 14 números do CNPJ do seu MEI.");
      if (businessName.trim().length < 3) return Alert.alert("Informe o nome da empresa (razão social do MEI).");
    }
    if (!accepted)
      return Alert.alert(
        "Aceite os Termos de Uso e a Política de Privacidade.",
      );

    setBusy(true);
    const { data, error } = await settle(supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          phone: digits,
          role,
          terms_version: TERMS_VERSION,
          ...(role === "driver"
            ? {
                person_type: personType,
                cnpj: personType === "mei" ? onlyDigits(cnpj) : null,
                business_name: personType === "mei" ? businessName.trim() : null,
              }
            : {}),
        },
      },
    }));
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
    if (role === "driver") {
      // já logado: grava o tipo de cadastro agora. Correção A9: erro não é
      // mais ignorado — avisa e a escolha fica nos metadados para o app
      // reaplicar (PF ou MEI) ao abrir, até chosen=true no banco.
      const { error: bizError } = await supabase.rpc("set_driver_business", {
        p_type: personType,
        p_cnpj: personType === "mei" ? onlyDigits(cnpj) : null,
        p_name: personType === "mei" ? businessName.trim() : null,
      });
      if (bizError) {
        Alert.alert(
          "Cadastro PF/MEI",
          "Sua conta foi criada, mas a escolha de Pessoa Física/MEI ainda não foi gravada. Ela será tentada de novo ao abrir o app; confira também no Perfil.",
        );
      }
    }
    router.replace("/");
  }

  return (
    <Screen edges={["bottom"]} variant="navy">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Stepper
            labels={role === "driver" ? ["Cadastro", "Documentos", "Aprovação"] : ["Seus dados", "Pronto"]}
            current={1}
          />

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

          <Card style={{ gap: 16 }}>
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

          {role === "driver" && (
            <View style={{ gap: 10 }}>
              <T v="strong" style={{ fontSize: 14 }}>
                Você vai dirigir como? (obrigatório)
              </T>
              <Row gap={10}>
                {(
                  [
                    { key: "pf", label: "Pessoa Física", icon: "person-outline", desc: "Roda só com o CPF" },
                    { key: "mei", label: "MEI", icon: "briefcase-outline", desc: "Recebe no CNPJ do MEI" },
                  ] as const
                ).map((o) => {
                  const on = personType === o.key;
                  return (
                    <Pressable
                      key={o.key}
                      onPress={() => setPersonType(o.key)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Dirigir como ${o.label}. ${o.desc}`}
                      style={{
                        flex: 1,
                        gap: 4,
                        padding: 14,
                        borderRadius: 14,
                        borderWidth: 2,
                        borderColor: on ? colors.brand : colors.border,
                        backgroundColor: on ? colors.brandBg : colors.bg,
                      }}>
                      <Row gap={8}>
                        <Icon name={o.icon} size={20} color={on ? colors.brand : colors.text} />
                        <T v="strong" style={{ fontSize: 15 }}>{o.label}</T>
                        {on && <Icon name="checkmark-circle" size={18} color={colors.brand} />}
                      </Row>
                      <T v="caption" style={{ fontSize: 12 }}>{o.desc}</T>
                    </Pressable>
                  );
                })}
              </Row>
              {personType === "mei" && (
                <>
                  <Input
                    label="CNPJ do MEI"
                    icon="briefcase-outline"
                    value={cnpj}
                    onChangeText={(v) => setCnpj(formatCnpj(v))}
                    keyboardType="number-pad"
                    placeholder="00.000.000/0000-00"
                  />
                  <Input
                    label="Nome da empresa (razão social)"
                    icon="business-outline"
                    value={businessName}
                    onChangeText={setBusinessName}
                    autoCapitalize="words"
                  />
                </>
              )}
              <T v="caption" style={{ fontSize: 12 }}>
                A escolha fica no seu cadastro e a equipe VELO confere na aprovação. Se um dia abrir MEI (ou fechar), dá para trocar depois no Perfil.
              </T>
            </View>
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
          </Card>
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
