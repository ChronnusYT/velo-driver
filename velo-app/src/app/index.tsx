import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';

import { Loading } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { TERMS_VERSION } from '@/lib/terms';
import { permissionsDone } from '@/lib/permissions';

/** Decide a tela inicial conforme login, aceite dos termos e tipo de conta. */
export default function Index() {
  const { session, profile, loading } = useAuth();
  // null = ainda verificando; para quem cada verificação valeu
  const [terms, setTerms] = useState<{ uid: string; ok: boolean } | null>(null);
  const uid = profile?.id;

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    supabase
      .from('profiles')
      .select('terms_version')
      .eq('id', uid)
      .single()
      .then(({ data, error }) => {
        if (!alive) return;
        // se o servidor ainda não tem a coluna (Velo 08 não rodado), não bloqueia o uso
        const ok = Boolean(error) || (data as { terms_version: string | null } | null)?.terms_version === TERMS_VERSION;
        setTerms({ uid, ok });
      });
    return () => {
      alive = false;
    };
  }, [uid]);

  if (loading) return <Loading />;
  if (!session) return <Redirect href="/login" />;
  if (!profile || !terms || terms.uid !== profile.id) return <Loading />;
  if (!terms.ok) return <Redirect href={{ pathname: '/termos', params: { aceitar: '1' } }} />;
  // Pacote 40: na primeira vez neste aparelho, pede as permissões explicando cada uma
  if (!permissionsDone()) return <Redirect href="/permissoes" />;
  if (profile.role === 'driver') return <Redirect href="/driver" />;
  return <Redirect href="/passenger" />;
}
