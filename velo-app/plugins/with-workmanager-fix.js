/**
 * Corrige o crash ao abrir o APK:
 *   "Failed to create an instance of class androidx.work.impl.WorkDatabase"
 * O react-native-maps traz o WorkManager 2.9 (feito para o Room 2.6), mas o app
 * acaba usando um Room mais novo. Forçamos o WorkManager 2.10 (compatível) e
 * impedimos o R8 de apagar as classes do banco interno na otimização do APK.
 */
const fs = require('fs');
const path = require('path');
const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

const DEP = 'implementation("androidx.work:work-runtime:2.10.1")';
const RULES = `
# VELO: WorkManager/Room (não remover na otimização)
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.** { *; }
-keep class androidx.room.** { *; }
-dontwarn androidx.work.**
`;

module.exports = function withWorkManagerFix(config) {
  config = withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes('androidx.work:work-runtime')) {
      c.modResults.contents = c.modResults.contents.replace(
        /dependencies\s*\{/,
        (m) => `${m}\n    // VELO: WorkManager compatível com o Room do app\n    ${DEP}`,
      );
    }
    return c;
  });
  config = withDangerousMod(config, [
    'android',
    async (c) => {
      const file = path.join(c.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!cur.includes('VELO: WorkManager')) fs.writeFileSync(file, cur + RULES);
      return c;
    },
  ]);
  return config;
};
