import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';

import { MenuRow, MenuSection } from '@/components/menu-list';
import { Badge, Button, Icon, Input, Plate, Row, T, colors, radius, type IconName } from '@/components/ui';
import type { DriverSummary } from '@/lib/driver-summary';
import { errorMessage, settle, supabase } from '@/lib/supabase';

const CAT_INFO: Record<string, { name: string; rule: string; icon: IconName }> = {
  carro: { name: 'VELO Carro', rule: 'Carro 4 portas, ano 2012 ou mais novo, com ar-condicionado', icon: 'car-outline' },
  conforto: { name: 'VELO Conforto', rule: 'Carro espaçoso com ar-condicionado, ano 2016 ou mais novo', icon: 'snow-outline' },
  premium: { name: 'VELO Premium', rule: 'Sedã ou SUV, ano 2018 ou mais novo, nota acima de 4,8', icon: 'diamond-outline' },
  xl: { name: 'VELO XL', rule: 'Carro de 7 lugares (até 6 passageiros)', icon: 'people-outline' },
  pet: { name: 'VELO Pet', rule: 'Aceita levar pets (em caixa de transporte ou com guia)', icon: 'paw-outline' },
  moto: { name: 'VELO Moto', rule: 'Moto até 10 anos, capacete extra para o passageiro', icon: 'bicycle-outline' },
  entrega_moto: { name: 'VELO Entrega Moto', rule: 'Pacotes pequenos até 10 kg, com baú ou bag', icon: 'cube-outline' },
  entrega_carro: { name: 'VELO Entrega Carro', rule: 'Pacotes até 30 kg no porta-malas', icon: 'cube-outline' },
};

/** Veículo do motorista: dados atuais, categorias e pedido de troca. */
export default function Veiculo() {
  const [s, setS] = useState<DriverSummary | null>(null);
  const [editing, setEditing] = useState(false);
  const [plate, setPlate] = useState('');
  const [model, setModel] = useState('');
  const [color, setColor] = useState('');
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_driver_summary');
    if (error) return Alert.alert('Veículo', 'Os dados do veículo não estão disponível agora. Confira a internet e tente de novo; se continuar, fale com a VELO.');
    setS(data as DriverSummary);
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function submit() {
    setBusy(true);
    const { error } = await settle(supabase.rpc('request_vehicle_change', {
      p_plate: plate,
      p_model: model,
      p_color: color,
      p_year: Number(year),
    }));
    setBusy(false);
    if (error) return Alert.alert('Não foi possível enviar', errorMessage(error));
    setEditing(false);
    Alert.alert(
      'Pedido enviado',
      'A equipe VELO vai conferir o veículo. Envie também o CRLV do carro novo em Documentos. Enquanto isso, você segue rodando com o veículo atual.',
      [{ text: 'Ir para Documentos', onPress: () => router.push('/documentos') }, { text: 'OK' }],
    );
    load();
  }

  async function cancelRequest() {
    const { error } = await supabase.rpc('cancel_vehicle_change');
    if (error) return Alert.alert('Erro', errorMessage(error));
    load();
  }

  const v = s?.vehicle;
  const req = s?.vehicle_request;
  const cats = s?.categories ?? ['carro'];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior="padding" keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {v && (
          <View style={styles.car}>
            <View style={styles.carIcon}>
              <Icon name="car-sport" size={34} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T v="h2">{v.model}</T>
              <T v="caption">
                {v.color}
                {v.year ? ` · ${v.year}` : ''}
              </T>
            </View>
            <Plate plate={v.plate} />
          </View>
        )}

        {req?.status === 'pending' && (
          <MenuSection title="TROCA EM ANÁLISE">
            <MenuRow
              icon="hourglass-outline"
              title={`${req.model} ${req.color} · ${req.year}`}
              subtitle={`Placa ${req.plate} · enviado em ${new Date(req.created_at).toLocaleDateString('pt-BR')}`}
              right={<Badge label="Em análise" tone="info" />}
            />
            <MenuRow icon="close-circle-outline" title="Cancelar pedido de troca" danger onPress={cancelRequest} last />
          </MenuSection>
        )}
        {req?.status === 'rejected' && (
          <View style={styles.notice}>
            <Icon name="alert-circle-outline" size={20} color={colors.danger} />
            <T v="caption" style={{ flex: 1 }}>
              A troca para {req.model} ({req.plate}) foi recusada{req.note ? `: ${req.note}` : '.'}
            </T>
          </View>
        )}

        <MenuSection title="CATEGORIAS" footer="As categorias são liberadas pela equipe VELO conforme o veículo e sua nota.">
          {Object.entries(CAT_INFO).map(([k, c], i, arr) => (
            <MenuRow
              key={k}
              icon={c.icon}
              title={c.name}
              subtitle={c.rule}
              right={cats.includes(k) ? <Badge label="Ativa" tone="brand" /> : <Badge label="Não liberada" tone="neutral" />}
              last={i === arr.length - 1}
            />
          ))}
        </MenuSection>

        {!editing ? (
          <Button
            title={v ? 'Trocar de veículo' : 'Cadastrar veículo'}
            icon="swap-horizontal"
            variant="secondary"
            onPress={() => setEditing(true)}
          />
        ) : (
          <MenuSection title="NOVO VEÍCULO">
            <View style={{ padding: 14, gap: 12 }}>
              <Input label="Placa" value={plate} onChangeText={setPlate} autoCapitalize="characters" placeholder="ABC1D23" maxLength={8} />
              <Input label="Modelo" value={model} onChangeText={setModel} placeholder="Ex.: Onix Plus" />
              <Row gap={10}>
                <View style={{ flex: 1 }}>
                  <Input label="Cor" value={color} onChangeText={setColor} placeholder="Prata" />
                </View>
                <View style={{ width: 110 }}>
                  <Input label="Ano" value={year} onChangeText={setYear} keyboardType="number-pad" maxLength={4} placeholder="2022" />
                </View>
              </Row>
              <T v="caption" style={{ fontSize: 12 }}>
                A troca só vale depois da aprovação. Isso protege o passageiro: o carro e a placa no app precisam ser os mesmos da rua.
              </T>
              <Row gap={10}>
                <Button title="Cancelar" variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setEditing(false)} />
                <Button title="Enviar para análise" size="md" style={{ flex: 2 }} onPress={submit} loading={busy} />
              </Row>
            </View>
          </MenuSection>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  car: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: radius.lg,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  carIcon: { width: 60, height: 60, borderRadius: 18, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: radius.md, backgroundColor: '#FDECEC' },
});
