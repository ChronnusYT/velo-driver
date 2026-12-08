// Adiciona a correção do crash (WorkManager) ao app.json. Rode: node aplicar-correcao.js
const fs = require('fs');
const p = 'app.json';
const d = JSON.parse(fs.readFileSync(p, 'utf8'));
d.expo.plugins = d.expo.plugins || [];
const name = './plugins/with-workmanager-fix';
if (!d.expo.plugins.some((x) => (Array.isArray(x) ? x[0] : x) === name)) d.expo.plugins.push(name);
fs.writeFileSync(p, JSON.stringify(d, null, 2) + '\n');
console.log('OK: correção adicionada ao app.json. Agora gere o APK de novo.');
