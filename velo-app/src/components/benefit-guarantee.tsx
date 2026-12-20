/**
 * Pacote 54 — anti-calote e benefícios (Velo 56).
 * - BenefitBadge: selo do passageiro (Ouro ganha Velo Coin bônus bancado
 *   pela margem da VELO; restrito perdeu a regalia, preço normal).
 * - GuaranteeCard: garantia de viagem longa/reincidência — Pix antecipado
 *   parcial direto ao motorista, abatido no final; corrida não inicia sem
 *   o motorista confirmar. Conta de teste é isenta (servidor decide).
 * Sem o SQL Velo 56, as RPCs não existem e nada é exibido (sem quebrar).
 */
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { Button, Card, Icon, Row, T, colors } from "@/components/ui";
import { money } from "@/lib/format";
import { errorMessage, supabase } from "@/lib/supabase";

type Benefit = {
  level?: string;
  is_test?: boolean;
  bonus_pct?: number;
  guarantee_long_km?: number;
  guarantee_pct?: number;
  trusted_long?: boolean;
  guarantee_all_rides?: boolean;
};

export function BenefitBadge() {
  const [b, setB] = useState<Benefit | null>(null);
  useEffect(() => {
    let alive = true;
    supabase.rpc("my_benefit").then(({ data, error }) => {
      if (alive && !error && data) setB(data as Benefit);
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!b || b.is_test) return null;
  if (b.level === "ouro") {
    return (
      <Row gap={8} style={{ alignItems: "center" }}>
        <Icon name="medal-outline" size={18} color={colors.brand} />
        <T style={{ flex: 1, fontSize: 13 }}>
          Passageiro Ouro: você ganha +{Number(b.bonus_pct ?? 0)}% em Velo Coin
          bônus a cada corrida paga. Obrigado por viajar bem com a VELO!
        </T>
      </Row>
    );
  }
  if (b.level === "restrito") {
    return (
      <Row gap={8} style={{ alignItems: "center" }}>
        <Icon name="shield-outline" size={18} color={colors.brand} />
        <T style={{ flex: 1, fontSize: 13 }}>
          Seus benefícios estão pausados por pendência em aberto. Regularize
          para voltar a ganhar Velo Coin bônus — o preço das corridas segue o
          normal.
        </T>
      </Row>
    );
  }
  if (b.guarantee_all_rides || !b.trusted_long) {
    return (
      <Row gap={8} style={{ alignItems: "center" }}>
        <Icon name="shield-outline" size={18} color={colors.brand} />
        <T style={{ flex: 1, fontSize: 13 }}>
          Em viagens acima de {Number(b.guarantee_long_km ?? 50)} km pedimos uma
          garantia de {Number(b.guarantee_pct ?? 30)}% em Pix antecipado ao
          motorista, abatida no valor final. Com boas avaliações e histórico,
          você paga só no fim.
        </T>
      </Row>
    );
  }
  return null;
}

type Guarantee = {
  required?: boolean;
  amount_cents?: number;
  status?: string | null;
  remaining_cents?: number;
};

export function GuaranteeCard({
  rideId,
  role,
  rideStatus,
}: {
  rideId: string;
  role: "passenger" | "driver";
  rideStatus: string;
}) {
  const [g, setG] = useState<Guarantee | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Pacote 62 (B6, lado do app): se a consulta falhar (sem internet), o
  // cartão não some mais — o servidor continua barrando o início enquanto
  // a garantia não é confirmada, então fica um caminho visível para resolver.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("ride_guarantee", {
        p_ride_id: rideId,
      });
      if (error) setLoadFailed(true);
      else {
        setLoadFailed(false);
        if (data) setG(data as Guarantee);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useEffect(() => {
    // fora do corpo do efeito: a consulta mexe no estado do cartão
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load, rideStatus]);

  if (!g && loadFailed) {
    return (
      <Card style={{ gap: 10, borderColor: colors.warning }}>
        <Row gap={10}>
          <Icon name="cloud-offline-outline" size={22} color={colors.text} />
          <T v="strong" style={{ flex: 1 }}>
            Não deu para conferir a garantia
          </T>
        </Row>
        <T style={{ fontSize: 13 }}>
          Confira a internet. Se esta viagem exigir garantia, a corrida só
          começa depois que ela for confirmada.
        </T>
        <Button title="Tentar de novo" variant="secondary" loading={loading} onPress={() => void load()} />
      </Card>
    );
  }
  if (!g?.required) return null;
  const amount = money(Number(g.amount_cents ?? 0));
  const remaining = money(Number(g.remaining_cents ?? 0));

  async function act(fn: string) {
    setBusy(true);
    setErr(null);
    // Pacote 62 (B13): o botão sempre para de girar, com erro visível
    try {
      const { data, error } = await supabase.rpc(fn, { p_ride_id: rideId });
      if (error) setErr(errorMessage(error));
      else if (data) setG(data as Guarantee);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: 10, borderColor: colors.cta }}>
      <Row gap={10}>
        <Icon name="shield-checkmark-outline" size={24} color={colors.text} />
        <T v="strong" style={{ flex: 1 }}>
          Garantia da viagem: {amount}
        </T>
      </Row>
      {g.status === "confirmada" ? (
        <T style={{ fontSize: 13 }}>
          Garantia confirmada. {role === "passenger"
            ? `No fim da corrida você paga só o restante: ${remaining}.`
            : `No fim, receba o restante: ${remaining}.`}
        </T>
      ) : g.status === "devolucao_pendente" ? (
        <>
          <T style={{ fontSize: 13 }}>
            Corrida cancelada antes do embarque: a garantia de {amount} deve
            ser devolvida integralmente por Pix.
          </T>
          {role === "driver" && (
            <Button
              title="Já devolvi a garantia"
              variant="secondary"
              loading={busy}
              onPress={() => act("driver_mark_guarantee_refunded")}
            />
          )}
        </>
      ) : g.status === "devolvida" ? (
        <T style={{ fontSize: 13 }}>Garantia devolvida. Obrigado!</T>
      ) : role === "passenger" ? (
        <>
          <T style={{ fontSize: 13 }}>
            Para esta viagem, pague {amount} de garantia em Pix direto ao
            motorista (chave no cartão de pagamento abaixo; se não aparecer, peça ao motorista no chat). O valor é abatido
            no fim — você pagará só {remaining} ao desembarcar. A corrida
            começa depois que o motorista confirmar o recebimento.
          </T>
          {g.status === "passageiro_pagou" ? (
            <T style={{ fontSize: 13 }}>
              Você marcou como pago. Aguardando o motorista confirmar…
            </T>
          ) : (
            <Button
              title="Já paguei a garantia"
              variant="brand"
              loading={busy}
              onPress={() => act("passenger_mark_guarantee_paid")}
            />
          )}
        </>
      ) : (
        <>
          <T style={{ fontSize: 13 }}>
            Esta corrida tem garantia de {amount} em Pix antecipado
            {g.status === "passageiro_pagou"
              ? " — o passageiro marcou como pago. Confira na sua conta e confirme para iniciar."
              : ". Confirme o recebimento antes de iniciar; no fim você recebe só o restante."}
          </T>
          <Button
            title="Confirmar recebimento da garantia"
            variant="brand"
            loading={busy}
            onPress={() => act("driver_confirm_guarantee")}
          />
        </>
      )}
      {err ? (
        <View>
          <T style={{ fontSize: 13 }}>{err}</T>
        </View>
      ) : null}
    </Card>
  );
}
