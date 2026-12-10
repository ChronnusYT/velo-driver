import { Component, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, Icon, T, colors } from './ui';

/**
 * Limite de erro (Pacote 33): sem ele, qualquer exceção durante a
 * renderização deixa a tela branca e o app inutilizável até a corrida
 * acabar. Com ele, a tela mostra uma mensagem em português e um botão
 * para tentar de novo, em vez de tela branca.
 *
 * Uso: envolver a raiz do app em _layout.tsx. Também pode envolver um
 * trecho de tela (ex.: o cartão de áudio da corrida) para o erro ficar
 * contido naquele trecho e o resto da tela continuar normal.
 */
interface ErrorBoundaryProps {
  children: ReactNode;
  /** Título da tela de fallback. */
  title?: string;
  /** Mensagem da tela de fallback. */
  message?: string;
  /** Chamado quando um erro é capturado (para log futuro). */
  onError?: (error: Error) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }

  private retry = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.body}>
            <Card style={styles.card}>
              <Icon name="alert-circle-outline" size={40} color={colors.danger} />
              <T v="title" style={styles.title}>
                {this.props.title ?? 'Algo deu errado'}
              </T>
              <T style={styles.message}>
                {this.props.message ??
                  'A tela não conseguiu abrir. Tente novamente — seus dados e a corrida não foram perdidos.'}
              </T>
              <Button title="Tentar novamente" icon="refresh" variant="brand" onPress={this.retry} />
            </Card>
          </View>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1, justifyContent: 'center', padding: 20 },
  card: { gap: 12, alignItems: 'center', paddingVertical: 24 },
  title: { textAlign: 'center' },
  message: { textAlign: 'center' },
});
