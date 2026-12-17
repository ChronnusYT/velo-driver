// só os pesos usados (importar o pacote inteiro colocaria todas as fontes no app)
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { NavyBackdrop, colors, fonts, navyBase } from '@/components/ui';
import { ErrorBoundary } from '@/components/error-boundary';
import { UpdateBanner } from '@/components/update-banner';
import { AuthProvider } from '@/lib/auth';
import { checkForUpdateAndNotify } from '@/lib/update-notify';
import { installCrashLog, showLastCrash } from '@/lib/crash-log';
// registra a tarefa de localização e o tratamento de notificações ao abrir o app
import '@/lib/background-location';
import '@/lib/notifications';

SplashScreen.preventAutoHideAsync().catch(() => {});
// Pacote 60: grava o erro que fechar o app e mostra na próxima abertura
installCrashLog();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync().catch(() => {});
  }, [loaded, error]);

  useEffect(() => {
    const t = setTimeout(showLastCrash, 1500);
    return () => clearTimeout(t);
  }, []);

  // Atualização SÓ manual (Configurações > Buscar atualização).
  // Antes eram 3 coisas atualizando ao mesmo tempo e o app fechava em loop:
  // 1) o Expo automático ao abrir (checkAutomatically ON_LOAD),
  // 2) este _layout baixando em segundo plano ao abrir (applyUpdateNow),
  // 3) o botão Buscar atualização baixando + reiniciando.
  // Quando o botão reiniciava, o app abria e os outros dois tentavam
  // baixar/reiniciar de novo. Por isso: automático desligado no app.json
  // (checkAutomatically NEVER) e nada de baixar ao abrir aqui.
  //
  // Aviso de atualização disponível (Pacote 34): ao abrir o app e ao voltar
  // para o primeiro plano, só VERIFICA se há atualização nova — nunca baixa
  // nem instala sozinho. Se houver versão nova, avisa por notificação local
  // e pelo banner (UpdateBanner); a instalação continua manual, pelo botão
  // "Atualizar agora" do banner ou "Buscar atualização" em Configurações.
  useEffect(() => {
    let alive = true;
    void checkForUpdateAndNotify();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && alive) void checkForUpdateAndNotify();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  if (!loaded && !error) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <AuthProvider>
        <Stack
          screenOptions={{
            // Pacote 38: topo azul VELO com detalhes brancos em todas as telas com título
            headerStyle: { backgroundColor: navyBase },
            headerBackground: () => <NavyBackdrop />,
            headerTintColor: '#FFFFFF',
            // barra de status clara sobre o azul; telas de mapa pedem a escura logo abaixo
            statusBarStyle: 'light',
            headerTitleStyle: { fontFamily: fonts.displaySemi, fontSize: 18 },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
            animation: 'fade',
            animationDuration: 200, // DS VELO: fade 200ms
          }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="signup" options={{ title: 'Criar conta', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="recuperar-senha" options={{ title: 'Recuperar senha', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="passenger" options={{ headerShown: false, statusBarStyle: 'dark' }} />
          <Stack.Screen name="driver" options={{ headerShown: false, statusBarStyle: 'dark' }} />
          <Stack.Screen name="history" options={{ title: 'Minhas corridas', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="corrida/[id]" options={{ title: 'Detalhes da corrida', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="ganhos" options={{ title: 'Ganhos e acerto', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="carry" options={{ title: 'Velo Carry', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="termos" options={{ title: 'Termos e privacidade', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="chat" options={{ title: 'Chat da corrida', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="menu" options={{ title: 'Menu', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="conta" options={{ title: 'Menu', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="velocash" options={{ title: 'Velo Coin', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="planejamento" options={{ title: 'Planejamento de Ganhos', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="manutencao" options={{ title: 'Lembretes de manutenção', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="beneficios" options={{ title: 'Velo Benefícios', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="pix" options={{ title: 'Chave Pix', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="suporte" options={{ title: 'Fale com a VELO', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="sugestao" options={{ title: 'Sugerir melhoria', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="solicitacoes" options={{ title: 'Solicitações', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="preferencias-chamadas" options={{ title: 'Preferências de chamadas', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="acerto" options={{ title: 'Acerto com a VELO', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="permissoes" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="destino" options={{ headerShown: false, statusBarStyle: 'dark', animation: 'slide_from_bottom', animationDuration: 300 }} />
          <Stack.Screen name="config" options={{ title: 'Configuração', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="areas-bloqueadas" options={{ title: 'Áreas sem corridas', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="perfil" options={{ title: 'Meu perfil', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="veiculo" options={{ title: 'Veículo', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="documentos" options={{ title: 'Documentos', headerBackTitle: 'Voltar' }} />
          <Stack.Screen name="seguranca" options={{ title: 'Segurança e ajuda', headerBackTitle: 'Voltar' }} />
        </Stack>
          <UpdateBanner />
        </AuthProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
