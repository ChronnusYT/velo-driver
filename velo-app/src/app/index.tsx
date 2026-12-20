import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';

import { Button, Loading, Screen, T } from '@/components/ui';
import { View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { TERMS_VERSION } from '@/lib/terms';
import { permissionsDone, requestNativePermissions } from '@/lib/permissions';

/** Decide a tela inicial conforme login, aceite dos termos e tipo de conta. */
export default function Index() {
  const { session, profile, loading, profileError, refreshProfile, signOut } = useAuth();
  // null = ainda verificando; para quem cada verificação valeu
  const [terms, setTerms] = useState<{ uid: string; ok: boolean } | null>(null);
  const uid = profile?.id;
  // Pacote 41: janelas de permissão do próprio celular na primeira abertura
  const [permsOk, setPermsOk] = useState(permissionsDone);
  const termsOk = !!terms && terms.uid === uid && terms.ok;

  useEffect(() => {
    if (!termsOk || permsOk) return;
    let alive = true;
    // Pacote 62 (B13): janela de permissão que não responde não prende a abertura
    const giveUp = setTimeout(() => alive && setPermsOk(true), 30000);
    requestNativePermissions().finally(() => alive && setPermsOk(true));
    return () => {
      alive = false;
      clearTimeout(giveUp);
    };
  }, [termsOk, permsOk]);

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    supabase
      .from('profiles')
      .select('terms_version')
      .eq('id', uid)
      .single()
      .then(
        ({ data, error }) => {
          if (!alive) return;
          // se o servidor ainda não tem a coluna (Velo 08 não rodado), não bloqueia o uso
          const ok = Boolean(error) || (data as { terms_version: string | null } | null)?.terms_version === TERMS_VERSION;
          setTerms({ uid, ok });
        },
        // Pacote 62 (B13): falha de rede não deixa a abertura girando para sempre
        () => alive && setTerms({ uid, ok: true }),
      );
    return () => {
      alive = false;
    };
  }, [uid]);

  if (loading) return <Loading />;
  if (!session) return <Redirect href="/login" />;
  // Correção A7: perfil falhou ao carregar — saída com tentar de novo/sair,
  // nunca loading infinito.
  if (!profile)
    return (
      <Screen>
        <View style={{ flex: 1, justifyContent: 'center', gap: 16, padding: 24 }}>
          <T v="title" style={{ textAlign: 'center' }}>Algo deu errado</T>
          <T v="caption" style={{ textAlign: 'center' }}>
            {profileError ?? 'Não foi possível carregar sua conta.'}
          </T>
          <Button title="Tentar de novo" onPress={() => refreshProfile()} />
          <Button title="Sair da conta" variant="ghost" onPress={() => signOut()} />
        </View>
      </Screen>
    );
  if (!terms || terms.uid !== profile.id) return <Loading />;
  if (!terms.ok) return <Redirect href={{ pathname: '/termos', params: { aceitar: '1' } }} />;
  // enquanto as janelas do celular estão abertas, fica a tela de abertura por trás
  if (!permsOk) return <Loading />;
  if (profile.role === 'driver') return <Redirect href="/driver" />;
  return <Redirect href="/passenger" />;
}
