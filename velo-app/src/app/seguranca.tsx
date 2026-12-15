import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection, ToggleRow } from '@/components/menu-list';
import { Icon, Segmented, T, colors, fonts, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { updateSettings, useSettings } from '@/lib/settings';

const SUPPORT_EMAIL = 'velodriver.adm@gmail.com';

const FAQ_PASSENGER: { q: string; a: string }[] = [
  { q: 'Como escolho entre Carro, Premium e Moto?', a: 'Depois de marcar o destino, aparecem as categorias com preço e tempo de chegada. Toque na que preferir e confirme.' },
  { q: 'Como pago a corrida?', a: 'Por Pix ou em dinheiro direto ao motorista. Você escolhe antes de confirmar e pode deixar uma forma padrão em Configurações.' },
  { q: 'Posso cancelar?', a: 'Pode, enquanto o motorista ainda não chegou. Toque em "Cancelar corrida" no painel da corrida.' },
  { q: 'O motorista vê meu telefone?', a: 'Não. Vocês conversam pelo chat da corrida, sem expor o número.' },
  { q: 'Como minha família acompanha a viagem?', a: 'Durante a corrida, toque em "Compartilhar". Quem receber o link vê o carro no mapa em tempo real.' },
];

const TIPS_PASSENGER = [
  ['car-outline', 'Confira carro e placa', 'Antes de entrar, veja se o modelo e a placa batem com o app.'],
  ['share-social-outline', 'Compartilhe a viagem', 'Mande o link para alguém de confiança acompanhar.'],
  ['chatbubbles-outline', 'Use o chat da corrida', 'Seu número de telefone fica protegido.'],
  ['person-outline', 'Sente atrás', 'Principalmente sozinho(a) e à noite.'],
];

const TIPS_DRIVER = [
  ['eye-outline', 'Confira o passageiro', 'Pergunte o nome antes de iniciar. Se não bater, não embarque.'],
  ['navigate-outline', 'Siga a rota do app', 'A rota fica registrada e a família do passageiro pode acompanhar.'],
  ['chatbubbles-outline', 'Use o chat da corrida', 'Assim seu telefone pessoal não circula.'],
  ['moon-outline', 'À noite', 'Use o mapa Automático ou Noturno em Configurações e evite parar em locais escuros.'],
];

const FAQ_DRIVER: { q: string; a: string }[] = [
  { q: 'Como funciona o Giro-Back?', a: 'A cada km rodado com passageiro você acumula um valor extra, pago junto no acerto semanal. O total aparece em Ganhos.' },
  { q: 'Quando recebo o acerto semanal?', a: 'A semana fecha no domingo. Na segunda você vê o valor em Ganhos: corridas, menos a comissão, mais o Giro-Back, menos as parcelas do Velo Carry.' },
  { q: 'Posso recusar corridas?', a: 'Pode. Ignorar uma oferta não gera multa. Cancelar depois de aceitar conta na sua taxa de conclusão, que aparece no seu perfil.' },
  { q: 'O passageiro vê meu telefone?', a: 'Não. Vocês conversam pelo chat da corrida. O passageiro vê seu primeiro nome, foto, carro e placa.' },
  { q: 'Como subo de nível?', a: 'Os níveis Bronze, Prata, Ouro e Diamante dependem de corridas feitas, nota e tempo na VELO. Veja o que falta em Ganhos.' },
];

/** Central de segurança e ajuda do motorista. */
export default function Seguranca() {
  const { aba } = useLocalSearchParams<{ aba?: string }>();
  const [tab, setTab] = useState<'seguranca' | 'ajuda'>(aba === 'ajuda' ? 'ajuda' : 'seguranca');
  const [open, setOpen] = useState<number | null>(null);
  const isDriver = useAuth().profile?.role === 'driver';
  const s = useSettings();
  const FAQ = isDriver ? FAQ_DRIVER : FAQ_PASSENGER;
  const TIPS = isDriver ? TIPS_DRIVER : TIPS_PASSENGER;

  const call = (n: string) => Linking.openURL(`tel:${n}`);
  const mail = (subject: string) => Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`);

  return (
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 40 }}>
      <Segmented
        options={[
          { key: 'seguranca', label: 'Segurança', icon: 'shield-half-outline' },
          { key: 'ajuda', label: 'Ajuda', icon: 'help-buoy-outline' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'seguranca' ? (
        <>
          <View style={styles.sos}>
            <View style={styles.sosIcon}>
              <T style={{ color: '#FFFFFF', fontFamily: fonts.display, fontSize: 16 }}>SOS</T>
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <T v="strong">Botão SOS na corrida</T>
              <T v="caption" style={{ fontSize: 13 }}>
                Durante a corrida, toque no botão vermelho SOS no topo da tela. A equipe VELO recebe sua localização na hora e você pode ligar para o 190.
              </T>
            </View>
          </View>

          <MenuSection title="PIN DE SEGURANÇA">
            <ToggleRow
              icon="key-outline"
              title="PIN de segurança"
              subtitle="Código de 4 dígitos para iniciar a corrida"
              value={s.pinSeguranca}
              onChange={(v) => updateSettings({ pinSeguranca: v })}
            />
            {s.pinSeguranca ? (
              <MenuRow
                icon="shield-checkmark-outline"
                title="PIN ativo"
                subtitle="O motorista precisa do código de 4 dígitos da corrida para iniciar. O código aparece no cartão da corrida."
                last
              />
            ) : (
              <MenuRow
                icon="information-circle-outline"
                title="PIN desligado"
                subtitle="Nesta versão o servidor ainda gera o código de verificação da corrida e o motorista vai pedir o código para iniciar. Viajar sem código depende de uma mudança no servidor (Velo 36) e ainda não está ativa."
                last
              />
            )}
          </MenuSection>

          <MenuSection title="EMERGÊNCIA">
            <MenuRow icon="shield-outline" title="Polícia Militar" subtitle="190" onPress={() => call('190')} />
            <MenuRow icon="medkit-outline" title="SAMU" subtitle="192" onPress={() => call('192')} />
            <MenuRow icon="flame-outline" title="Bombeiros" subtitle="193" onPress={() => call('193')} last />
          </MenuSection>

          <MenuSection title="DICAS DA VELO">
            {TIPS.map(([ic, t, d], i, arr) => (
              <MenuRow key={t} icon={ic as 'eye-outline'} title={t} subtitle={d} last={i === arr.length - 1} />
            ))}
          </MenuSection>
        </>
      ) : (
        <>
          <MenuSection title="FALE COM A VELO">
            <MenuRow icon="mail-outline" title="Enviar e-mail ao suporte" subtitle={SUPPORT_EMAIL} onPress={() => mail('Suporte VELO Driver')} />
            <MenuRow icon="cash-outline" title={isDriver ? 'Problema com pagamento ou acerto' : 'Problema com pagamento'} onPress={() => mail(isDriver ? 'Acerto semanal' : 'Pagamento')} />
            {!isDriver && <MenuRow icon="bag-handle-outline" title="Esqueci um objeto no carro" onPress={() => mail('Objeto esquecido')} />}
            <MenuRow icon="car-outline" title="Problema em uma corrida" subtitle="Informe data, hora e o destino" onPress={() => mail('Problema em corrida')} />
            <MenuRow icon="bug-outline" title="O app travou ou deu erro" onPress={() => mail('Erro no aplicativo')} last />
          </MenuSection>

          <MenuSection title="PERGUNTAS FREQUENTES">
            {FAQ.map((f, i) => (
              <Pressable
                key={f.q}
                onPress={() => setOpen(open === i ? null : i)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open === i }}
                style={[styles.faq, i < FAQ.length - 1 && styles.sep]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <T style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 15 }}>{f.q}</T>
                  <Icon name={open === i ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
                </View>
                {open === i && (
                  <T v="caption" style={{ fontSize: 14, lineHeight: 20 }}>
                    {f.a}
                  </T>
                )}
              </Pressable>
            ))}
          </MenuSection>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  sos: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    padding: 16,
    borderRadius: radius.lg,
    backgroundColor: '#FDECEC',
  },
  sosIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  faq: { padding: 14, gap: 8, backgroundColor: colors.bg },
  sep: { borderBottomWidth: 1, borderBottomColor: colors.border },
});
