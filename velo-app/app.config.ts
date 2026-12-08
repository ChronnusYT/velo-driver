/// <reference types="node" />
import { existsSync } from 'fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// - Mapa: MapLibre + OpenFreeMap (OpenStreetMap). Não precisa de chave do Google.
// - google-services.json (Firebase) é usado só se existir na raiz do projeto:
//   é ele que liga as notificações push no Android.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(existsSync('./google-services.json') ? { googleServicesFile: './google-services.json' } : {}),
  },
});
