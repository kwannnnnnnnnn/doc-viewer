// 안드로이드 앱용 화면 파일 모으기: 웹앱 파일을 www/로 복사하고 Capacitor 연결 파일을 넣는다.
// 사용: node scripts/build-www.mjs  (그다음 npx cap sync android)
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of ['index.html', 'style.css', 'app.js', 'extras.js', 'native.js', 'touch-select.js', 'manifest.webmanifest']) cpSync(join(root, f), join(out, f));
for (const d of ['icons', 'vendor']) cpSync(join(root, d), join(out, d), { recursive: true });
cpSync(join(root, 'node_modules/@capacitor/core/dist/capacitor.js'), join(out, 'vendor/capacitor.js'));
// 앱에서만 Capacitor 연결 파일을 먼저 불러온다(웹 주소판에는 넣지 않음)
const html = readFileSync(join(out, 'index.html'), 'utf8');
const tag = '<script type="module" src="app.js"></script>';
if (!html.includes(tag)) throw new Error('index.html에서 app.js 줄을 못 찾음');
writeFileSync(join(out, 'index.html'), html.replace(tag, '<script src="vendor/capacitor.js"></script>\n  ' + tag));
console.log('www 준비 완료');
