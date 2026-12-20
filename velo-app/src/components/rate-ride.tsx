import { GIROBACK_VISIVEL } from '@/lib/features';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { money, paymentLabel } from '@/lib/format';
import { errorMessage, supabase } from '@/lib/supabase';
import type { Ride } from '@/lib/types';
import { Badge, Button, Icon, Input, Row, T, colors } from './ui';
import { BelongingsReminder } from './belongings';

/** Fim da corrida: valor, Giro-Back (motorista) e avaliação. */
/** `onBlue`: textos claros para a folha azul retrátil (Pacote 47). */
export function RateRide({ ride, who, onDone, onBlue }: { ride: Ride; who: string; onDone: () => void; onBlue?: boolean }) {
  const titleColor = onBlue ? '#FFFFFF' : undefined;
  const subColor = onBlue ? colors.darkMuted : undefined;
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const isDriver = who === 'o passageiro';

  async function send() {
    setBusy(true);
    // Pacote 62 (B13): o botão sempre para de girar, com erro visível
    let error: { message: string } | null = null;
    try {
      ({ error } = await supabase.rpc('rate_ride', {
        p_ride_id: ride.id,
        p_stars: stars,
        p_comment: comment.trim() || null,
      }));
    } catch (e) {
      error = { message: errorMessage(e) };
    } finally {
      setBusy(false);
    }
    if (error && !/duplicate/i.test(error.message)) {
      Alert.alert('Não foi possível enviar', errorMessage(error));
      return;
    }
    onDone();
  }

  return (
    <View style={{ gap: 14 }}>
      <Row gap={10}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: 'rgba(0,205,149,0.15)',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Icon name="checkmark-done" size={22} color={colors.brand} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="h2" style={{ color: titleColor }}>Corrida concluída</T>
          <T v="caption" style={{ color: subColor }}>{isDriver ? 'Seu ganho nesta corrida' : 'Obrigado por viajar com a VELO'}</T>
        </View>
      </Row>
      {!isDriver && <BelongingsReminder compact />}

      <Row style={{ justifyContent: 'space-between' }}>
        {/* Pacote 62 (B7): motorista vê só o ganho dele, nunca o total do passageiro */}
        <T v="money" style={{ color: titleColor }}>
          {money(isDriver ? Number(ride.fare_cents) - Number(ride.commission_cents ?? 0) : ride.fare_cents)}
        </T>
        <Badge label={paymentLabel[ride.payment_method]} tone="cta" icon="wallet-outline" />
      </Row>

      {GIROBACK_VISIVEL && isDriver && ride.giroback_cents > 0 && (
        <Badge
          label={`+ ${money(ride.giroback_cents)} de Giro-Back · ${Number(ride.meter_km).toFixed(1)} km`}
          tone="brand"
          icon="speedometer-outline"
        />
      )}

      <T v="strong" style={{ textAlign: 'center', color: titleColor }}>
        Como foi {who}?
      </T>
      <Row style={{ justifyContent: 'center' }} gap={6}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => setStars(n)}
            accessibilityRole="button"
            accessibilityLabel={`${n} estrela${n > 1 ? 's' : ''}`}
            accessibilityState={{ selected: n === stars }}
            hitSlop={6}>
            <Icon name={n <= stars ? 'star' : 'star-outline'} size={38} color={n <= stars ? colors.star : onBlue ? 'rgba(255,255,255,0.45)' : colors.border} />
          </Pressable>
        ))}
      </Row>
      <Input value={comment} onChangeText={setComment} placeholder="Deixe um comentário (opcional)" maxLength={500} />
      <Row>
        <Button title="Pular" variant="secondary" size="md" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Enviar avaliação" onPress={send} loading={busy} size="md" style={{ flex: 2 }} />
      </Row>
    </View>
  );
}
