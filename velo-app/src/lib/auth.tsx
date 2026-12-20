import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import { stopBackgroundLocation } from './background-location';
import { registerDevice } from './device';
import { clearPushToken, registerPushToken } from './notifications';
import { settle, supabase } from './supabase';
import type { Profile } from './types';

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  /** Correção A7: sessão existe mas o perfil não carregou (rede/servidor). */
  profileError: string | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setProfileError(null);
      return;
    }
    // Pacote 62 (B13): settle() nunca lança — sem internet a tela inicial
    // mostra "tentar de novo / sair" em vez de ficar carregando para sempre
    const { data, error } = await settle(
      supabase.from('profiles').select('id, full_name, phone, role').eq('id', s.user.id).single(),
    );
    if (error || !data) {
      // Correção A7: não finge que carregou — a tela inicial mostra
      // tentar de novo / sair em vez de loading infinito.
      setProfile(null);
      setProfileError('Não foi possível carregar sua conta. Confira a internet e tente de novo.');
      return;
    }
    setProfileError(null);
    setProfile(data as Profile);
    // registra o celular para receber avisos (nova corrida / corrida aceita)
    // e o aparelho na trava antifraude (Pacote 44/Velo 42; falha em silêncio
    // se o SQL ainda não foi aplicado)
    if (data) {
      registerPushToken();
      void registerDevice(s.user.id);
    }
  }, []);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        setSession(data.session);
        await loadProfile(data.session);
      })
      .catch(() => {
        // Pacote 62 (B13): falha ao ler a sessão nunca deixa a abertura girando
        setProfileError('Não foi possível abrir sua conta. Confira a internet e tente de novo.');
      })
      .finally(() => setLoading(false));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      // fora do callback para não travar o cliente do Supabase
      setTimeout(() => loadProfile(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  const value: AuthState = {
    session,
    profile,
    loading,
    profileError,
    refreshProfile: () => loadProfile(session),
    signOut: async () => {
      // sair nunca pode travar por causa de limpeza secundária
      try {
        await stopBackgroundLocation();
      } catch {}
      try {
        await clearPushToken();
      } catch {}
      await supabase.auth.signOut();
      setSession(null);
      setProfile(null);
      setProfileError(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth precisa estar dentro de <AuthProvider>');
  return ctx;
}
