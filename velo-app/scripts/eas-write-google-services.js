/**
 * Hook de build do EAS (eas-build-pre-install).
 *
 * Recria o google-services.json durante a construção a partir da
 * variável de ambiente do EAS GOOGLE_SERVICES_JSON.
 *
 * Por que isso existe: o google-services.json NÃO pode ir para o
 * repositório GitHub (que é público) e o EAS obedece o .gitignore
 * no upload — ou seja, mesmo com o arquivo na pasta local, ele
 * nunca chegava no servidor da construção e a build falhava em
 * :app:processReleaseGoogleServices. Com este hook, o arquivo é
 * entregue ao EAS como segredo (variável de ambiente) e recriado
 * aqui dentro, antes da fase nativa. Nada secreto é impresso no log.
 *
 * A variável pode estar guardada de três formas; todas funcionam:
 *  - tipo File: o valor é o caminho do arquivo no servidor da build
 *  - texto com o JSON cru
 *  - texto em base64
 */
const fs = require('fs');
const path = require('path');

const src = process.env.GOOGLE_SERVICES_JSON;

if (!src) {
  console.log(
    '[eas] GOOGLE_SERVICES_JSON não definida; google-services.json não será criado.',
  );
  process.exit(0);
}

let content;
if (fs.existsSync(src) && fs.statSync(src).isFile()) {
  // Variável do tipo File: o valor é o caminho do arquivo.
  content = fs.readFileSync(src);
} else if (src.trim().startsWith('{')) {
  // JSON cru guardado como texto.
  content = Buffer.from(src, 'utf8');
} else {
  // Base64 guardado como texto.
  content = Buffer.from(src, 'base64');
}

const projectRoot = path.join(__dirname, '..');
const targets = [
  path.join(projectRoot, 'android', 'app', 'google-services.json'),
  path.join(projectRoot, 'google-services.json'),
];

for (const dest of targets) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
  console.log(`[eas] google-services.json escrito em ${dest}`);
}
