import { useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';

import { Icon, Row, T, colors, fonts, radius, type IconName } from './ui';
import { money, shortAddress } from '@/lib/format';
import { kmLabel } from '@/lib/trip-draft';
import { CARD_APP_NOTICE } from '@/lib/payment-card';
import type { CategoryFare, PaymentMethod } from '@/lib/types';

/**
 * Escolha da corrida do passageiro (Pacote 41).
 *
 * Mesmo jeito de usar dos apps grandes de corrida, com o visual da VELO:
 * cartão de rota no topo, categorias em grupos com tempo e preço, linha de
 * pagamento que abre a escolha da forma de pagar e o botão principal em
 * degradê azul (cores do ícone do app: #0A1F44 → azul mais claro).
 */

/** Degradê azul da marca VELO Driver (fundo do ícone do app #0A1F44). */
export const VELO_GRADIENT = 'linear-gradient(120deg, #0A1F44 0%, #12357A 55%, #1C4FB0 100%)';
const LOGO_GREEN = '#00C490';

/* ------------------------------ topo -------------------------------- */

export function RouteCard({
  from,
  to,
  stops,
  km,
  minutes,
  onBack,
  onEdit,
}: {
  from: string;
  to: string;
  stops: number;
  km: number | null;
  minutes: number | null;
  onBack: () => void;
  onEdit: () => void;
}) {
  return (
    <View style={styles.routeCard}>
      <Pressable onPress={onBack} hitSlop={10} accessibilityRole="button" accessibilityLabel="Voltar e trocar o destino" style={styles.routeIconBtn}>
        <Icon name="chevron-back" size={22} color={colors.text} />
      </Pressable>
      <View style={{ flex: 1, gap: 6 }}>
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel="Editar local de embarque" hitSlop={6}>
          <Row gap={8}>
            <View style={styles.dotFrom} />
            <T numberOfLines={1} style={styles.routeTxt}>
              {shortAddress(from)}
            </T>
          </Row>
        </Pressable>
        {stops > 0 && (
          <T v="caption" style={{ fontSize: 11, marginLeft: 16, marginVertical: -3 }}>
            + {stops} {stops === 1 ? 'parada' : 'paradas'}
          </T>
        )}
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel="Editar destino" hitSlop={6}>
        <Row gap={8}>
          <View style={styles.dotTo} />
          <T numberOfLines={1} style={styles.routeTxt}>
            {shortAddress(to)}
          </T>
          {km != null && minutes != null && (
            <T v="caption" style={{ fontSize: 11 }}>
              {kmLabel(km)} · {minutes} min
            </T>
          )}
        </Row>
        </Pressable>
      </View>
      <Pressable onPress={onEdit} hitSlop={10} accessibilityRole="button" accessibilityLabel="Editar a viagem: destino e paradas" style={styles.routeIconBtn}>
        <Icon name="create-outline" size={20} color={colors.text} />
      </Pressable>
    </View>
  );
}

/* ---------------------------- categorias ----------------------------- */

const GROUPS: { title: string; codes: string[] }[] = [
  { title: 'Recomendações', codes: ['carro', 'moto'] },
  { title: 'Conforto', codes: ['conforto', 'premium', 'xl', 'pet'] },
  { title: 'Entrega', codes: ['entrega_moto', 'entrega_carro'] },
];

const ICON: Record<string, IconName> = {
  carro: 'car-outline',
  moto: 'bicycle',
  premium: 'car-sport',
  conforto: 'snow-outline',
  xl: 'people',
  pet: 'paw',
  entrega_moto: 'cube-outline',
  entrega_carro: 'cube-outline',
};

function clock(addMinutes: number) {
  const d = new Date(Date.now() + addMinutes * 60000);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export type FareRow = CategoryFare & { unavailable: boolean };

function CategoryRow({ f, on, best, fastest, onPress, onBlue }: { f: FareRow; on: boolean; best: boolean; fastest: boolean; onPress: () => void; onBlue?: boolean }) {
  const off = !f.active || f.unavailable;
  const eta = f.eta_minutes;
  const sub = !f.active
    ? 'Em breve'
    : f.unavailable
      ? 'Sem motoristas desta categoria por perto'
      : eta != null
        ? `${eta} min · chega ${clock(eta + Number(f.est_minutes ?? 0))}`
        : 'Procurando motoristas por perto';
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled: off }}
      accessibilityLabel={`${f.name}, ${money(f.fare_cents)}. ${sub}`}
      style={({ pressed }) => [styles.catRow, on && (onBlue ? styles.catRowOnBlue : styles.catRowOn), off && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}>
      <View style={[styles.catIcon, onBlue && styles.catIconBlue, on && { backgroundColor: onBlue ? LOGO_GREEN : '#0A1F44' }]}>
        <Icon name={ICON[f.category] ?? 'car-outline'} size={22} color={on ? (onBlue ? '#04103A' : '#FFFFFF') : onBlue ? '#FFFFFF' : '#0A1F44'} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <T style={{ fontFamily: fonts.bold, fontSize: 15, color: onBlue ? '#FFFFFF' : colors.text }} numberOfLines={1}>
          {f.name.replace(/^VELO\s+/i, '')}
        </T>
        <T v="caption" style={{ fontSize: 12, color: onBlue ? 'rgba(255,255,255,0.72)' : colors.muted }} numberOfLines={1}>
          {sub}
        </T>
        {!!f.description && f.active && !f.unavailable && (
          <T v="caption" style={{ fontSize: 11.5, color: onBlue ? 'rgba(255,255,255,0.55)' : '#8A93A6' }} numberOfLines={2}>
            {f.description}
          </T>
        )}
        {(best || fastest) && !off && (
          <Row gap={6} style={{ marginTop: 3 }}>
            {best && (
              <View style={[styles.tag, { backgroundColor: LOGO_GREEN }]}>
                <Icon name="pricetag" size={11} color="#04103A" />
                <T style={styles.tagTxt}>Melhor valor</T>
              </View>
            )}
            {fastest && (
              <View style={[styles.tag, { backgroundColor: '#E6ECFA' }]}>
                <Icon name="flash" size={11} color="#0A1F44" />
                <T style={styles.tagTxt}>Mais rápido</T>
              </View>
            )}
          </Row>
        )}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <Row gap={4}>
          {Number(f.surge_cents ?? 0) > 0 && <Icon name="trending-up" size={13} color={colors.amber} />}
          <T style={{ fontFamily: fonts.bold, fontSize: 16, color: onBlue ? '#FFFFFF' : colors.text }}>{money(f.fare_cents)}</T>
        </Row>
        <View style={[styles.check, onBlue && { borderColor: 'rgba(255,255,255,0.45)' }, on && (onBlue ? styles.checkOnBlue : styles.checkOn)]}>{on && <Icon name="checkmark" size={15} color={onBlue ? '#04103A' : '#FFFFFF'} />}</View>
      </View>
    </Pressable>
  );
}

/** Lista de categorias em grupos. `only` mostra só alguns grupos (painel fechado). */
export function CategoryGroups({
  fares: allFares,
  selected,
  onSelect,
  part,
  onBlue,
}: {
  fares: FareRow[];
  selected: string;
  onSelect: (code: string) => void;
  /** true quando a folha é o vidro azul (Pacote 47): textos claros */
  onBlue?: boolean;
  /** 'top' = só Recomendações (painel fechado); 'rest' = os outros grupos */
  part: 'top' | 'rest' | 'all';
}) {
  // Pacote 43: categoria desativada no painel não aparece (antes: "Em breve")
  const fares = allFares.filter((f) => f.active);
  const usable = fares.filter((f) => !f.unavailable);
  const best = usable.length > 1 ? usable.reduce((a, b) => (b.fare_cents < a.fare_cents ? b : a)).category : null;
  const withEta = usable.filter((f) => f.eta_minutes != null);
  const fastestCode =
    withEta.length > 1 ? withEta.reduce((a, b) => (Number(b.eta_minutes) < Number(a.eta_minutes) ? b : a)).category : null;
  const fastest = fastestCode === best ? null : fastestCode;

  // Pacote 43: categoria desativada no painel não aparece (antes: "Em breve")
  const known = new Set(GROUPS.flatMap((g) => g.codes));
  const groups = [...GROUPS, { title: 'Outras', codes: fares.filter((f) => !known.has(f.category)).map((f) => f.category) }]
    .map((g, i) => ({ ...g, i, rows: g.codes.map((c) => fares.find((f) => f.category === c)).filter((f): f is FareRow => !!f) }))
    .filter((g) => g.rows.length && (part === 'all' || (part === 'top' ? g.i === 0 : g.i > 0)));

  return (
    <View style={{ gap: 14 }}>
      {groups.map((g) => (
        <View key={g.title} style={{ gap: 6 }}>
          <T v="caption" style={[styles.groupTitle, onBlue && { color: 'rgba(255,255,255,0.65)' }]}>
            {g.title}
          </T>
          {g.rows.map((f) => (
            <CategoryRow
              key={f.category}
              f={f}
              on={f.category === selected}
              best={f.category === best}
              fastest={f.category === fastest}
              onPress={() => onSelect(f.category)}
              onBlue={onBlue}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

/* ----------------------------- pagamento ------------------------------ */

const PAY: Record<PaymentMethod, { icon: IconName; label: string; hint: string }> = {
  pix: { icon: 'qr-code-outline', label: 'Pix', hint: 'Direto para o motorista, no fim da corrida' },
  cash: { icon: 'cash-outline', label: 'Dinheiro', hint: 'Pague ao motorista no fim da corrida' },
  card: { icon: 'card-outline', label: 'Cartão na maquininha', hint: 'Crédito ou débito na maquininha do motorista' },
};

export function PaymentBar({
  payment,
  onChange,
  coinBal,
  useCoins,
  onToggleCoins,
  coinOff,
  noCardDriver,
  onBlue,
}: {
  payment: PaymentMethod;
  /** true quando a folha é o vidro azul (Pacote 47): textos claros */
  onBlue?: boolean;
  onChange: (p: PaymentMethod) => void;
  coinBal: number;
  useCoins: boolean;
  onToggleCoins: () => void;
  coinOff: number;
  noCardDriver: boolean;
}) {
  const [open, setOpen] = useState(false);
  const p = PAY[payment];
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Forma de pagamento: ${p.label}. Toque para trocar`}
        style={({ pressed }) => [styles.payBar, pressed && { opacity: 0.7 }]}>
        <Icon name={p.icon} size={20} color={onBlue ? '#FFFFFF' : '#0A1F44'} />
        <T style={{ fontFamily: fonts.semibold, fontSize: 14, flex: 1, color: onBlue ? '#FFFFFF' : colors.text }} numberOfLines={1}>
          {p.label}
          {useCoins && coinOff > 0 ? `  +  ${money(coinOff)} em Velo Coin` : ''}
        </T>
        {payment === 'card' && noCardDriver && <Icon name="alert-circle" size={18} color={colors.warning} />}
        <Icon name="chevron-forward" size={18} color={onBlue ? 'rgba(255,255,255,0.7)' : colors.muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} accessibilityLabel="Fechar">
          <Pressable style={styles.paySheet} onPress={() => {}}>
            <View style={styles.grab} />
            <T v="h2">Forma de pagamento</T>

            {coinBal > 0 && (
              <Pressable
                onPress={onToggleCoins}
                accessibilityRole="switch"
                accessibilityState={{ checked: useCoins }}
                style={[styles.coinCard, { backgroundImage: VELO_GRADIENT }]}>
                <View style={{ flex: 1 }}>
                  <T style={{ color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 15 }}>Velo Coin</T>
                  <T style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12.5 }}>
                    Saldo {money(coinBal)} · {useCoins ? `abate ${money(coinOff)} nesta corrida` : 'toque para usar nesta corrida'}
                  </T>
                </View>
                <View style={[styles.switch, useCoins && { backgroundColor: LOGO_GREEN }]}>
                  <View style={[styles.knob, useCoins && { alignSelf: 'flex-end' }]} />
                </View>
              </Pressable>
            )}

            <View style={styles.payList}>
              {(Object.keys(PAY) as PaymentMethod[]).map((k, i) => {
                const it = PAY[k];
                const on = k === payment;
                const warn = k === 'card' && noCardDriver;
                return (
                  <Pressable
                    key={k}
                    onPress={() => {
                      onChange(k);
                      setOpen(false);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => [styles.payRow, i > 0 && styles.sep, pressed && { backgroundColor: colors.surface }]}>
                    <Icon name={it.icon} size={22} color="#0A1F44" />
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: fonts.semibold, fontSize: 15 }}>{it.label}</T>
                      <T v="caption" style={{ fontSize: 12, color: warn ? colors.warning : colors.muted }}>
                        {warn ? 'Nenhum motorista com maquininha por perto agora' : it.hint}
                      </T>
                    </View>
                    <Icon name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? '#0A1F44' : '#B5BCCB'} />
                  </Pressable>
                );
              })}
              {/* Pacote 51: cartão cadastrado no app — estrutura pronta,
                  sem cobrança até haver CNPJ + provedor (payment-card.ts) */}
              <Pressable
                onPress={() => Alert.alert('Cartão no app', CARD_APP_NOTICE)}
                accessibilityRole="button"
                accessibilityLabel="Cartão no app, em construção"
                style={({ pressed }) => [styles.payRow, styles.sep, pressed && { backgroundColor: colors.surface }]}>
                <Icon name="card-outline" size={22} color={colors.muted} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.muted }}>Cartão no app</T>
                  <T v="caption" style={{ fontSize: 12 }}>
                    Crédito ou débito automático — em construção (ativa com o CNPJ)
                  </T>
                </View>
                <T v="caption" style={{ fontSize: 11, fontFamily: fonts.bold }}>EM BREVE</T>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/* ------------------------------ botão -------------------------------- */

export function GradientRequestButton({
  price,
  label,
  onPress,
  disabled,
  loading,
  onBlue,
}: {
  price: string | null;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  /** true sobre o vidro azul (Pacote 47): botão verde da logo para destacar */
  onBlue?: boolean;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      accessibilityLabel={`${label}${price ? `, ${price}` : ''}`}
      style={({ pressed }) => [styles.cta, onBlue ? styles.ctaOnBlue : { backgroundImage: VELO_GRADIENT }, off && { opacity: 0.5 }, pressed && { opacity: 0.88 }]}>
      {loading ? (
        <T style={[styles.ctaLabel, onBlue && { color: '#04103A' }]}>Pedindo…</T>
      ) : (
        <>
          {!!price && <T style={[styles.ctaPrice, onBlue && { color: '#04103A' }]}>{price}</T>}
          <T style={[styles.ctaLabel, onBlue && { color: '#04103A' }]}>{label}</T>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  routeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: radius.lg,
    paddingVertical: 10,
    paddingHorizontal: 6,
    boxShadow: '0 4px 16px rgba(6,16,58,0.16)',
  },
  routeIconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  routeTxt: { flex: 1, fontSize: 13.5, fontFamily: fonts.medium, color: colors.text },
  dotFrom: { width: 9, height: 9, borderRadius: 5, backgroundColor: LOGO_GREEN },
  dotTo: { width: 9, height: 9, borderRadius: 2, backgroundColor: '#0A1F44' },
  groupTitle: { fontSize: 12.5, fontFamily: fonts.semibold, color: '#7A8396', paddingHorizontal: 2, marginBottom: -2 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 10, borderRadius: radius.md, borderWidth: 1.5, borderColor: 'transparent' },
  catRowOn: { backgroundColor: '#EEF3FF', borderColor: '#C9D6F5' },
  // Pacote 47: linha selecionada sobre o vidro azul
  catRowOnBlue: { backgroundColor: 'rgba(255,255,255,0.14)', borderColor: 'rgba(0,196,144,0.65)' },
  catIconBlue: { backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  checkOnBlue: { backgroundColor: LOGO_GREEN, borderColor: LOGO_GREEN },
  ctaOnBlue: {
    backgroundColor: LOGO_GREEN,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    boxShadow: '0 6px 18px rgba(0,196,144,0.35), inset 0 1.5px 0 rgba(255,255,255,0.55)',
  },
  catIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#E6ECFA', alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  tagTxt: { fontFamily: fonts.bold, fontSize: 11, color: '#04103A' },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: '#C3C9D6', alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: '#0A1F44', borderColor: '#0A1F44' },
  payBar: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(6,16,58,0.5)', justifyContent: 'flex-end' },
  paySheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 18, paddingBottom: 34, gap: 14 },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#DDE2EC', marginBottom: 2 },
  coinCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radius.lg, padding: 14, overflow: 'hidden' },
  switch: { width: 46, height: 28, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.3)', padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF' },
  payList: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 58 },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  cta: { borderRadius: radius.lg, minHeight: 58, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, overflow: 'hidden' },
  ctaPrice: { color: '#FFFFFF', fontFamily: fonts.display, fontSize: 18, lineHeight: 22 },
  ctaLabel: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 15, lineHeight: 20 },
});
