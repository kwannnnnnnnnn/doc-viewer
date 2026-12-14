// 앱에 함께 들어가는 오픈소스 부품의 라이선스 고지 모으기 → vendor/THIRD-PARTY-NOTICES.txt
// 사용: node scripts/make-notices.cjs <암호 풀기 묶음 metafile.json(선택)>
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), nm = path.join(root, 'node_modules');
const direct = ['@rhwp/core', '@rhwp/editor', 'pdfjs-dist', 'docx-preview', 'jszip', 'xlsx', 'pptx-preview', 'exceljs', 'pdf-lib', 'officecrypto-tool', '@capacitor/core', '@capacitor/android'];
const pkgs = new Set(direct);
const meta = process.argv[2];
if (meta) {
  for (const k of Object.keys(JSON.parse(fs.readFileSync(meta, 'utf8')).inputs)) {
    const i = k.lastIndexOf('node_modules/'); if (i < 0) continue;
    const r = k.slice(i + 13).split('/'); pkgs.add(r[0].startsWith('@') ? r[0] + '/' + r[1] : r[0]);
  }
}
const ISC = (who) => `ISC License\n\nCopyright (c) ${who}\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
const MIT = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
let out = '내 문서 뷰어(문서뷰어)에 들어 있는 오픈소스 부품과 라이선스\nThird-party open source software used in this app\n';
const missing = [];
for (const p of [...pkgs].sort()) {
  const dir = path.join(nm, p);
  let j = {}; try { j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { continue; }
  const lic = j.license || (j.licenses || []).map((x) => x.type).join(' / ') || '?';
  const f = fs.readdirSync(dir).find((n) => /^(licen[cs]e|copying)(\.|-|$)/i.test(n));
  let text = f ? fs.readFileSync(path.join(dir, f), 'utf8').trim() : null;
  if (!text) {
    const who = typeof j.author === 'string' ? j.author : (j.author?.name || j.name + ' authors');
    text = /ISC/.test(lic) ? ISC(who) : /MIT/.test(lic) ? MIT(who) : null;
    if (!text) missing.push(p);
    text = text || `License: ${lic} (see ${j.homepage || j.repository?.url || 'package'})`;
  }
  out += `\n${'='.repeat(70)}\n${p} ${j.version} — ${lic}\n${j.homepage || j.repository?.url || ''}\n${'-'.repeat(70)}\n${text}\n`;
}
// PDF 보기에 쓰는 글꼴·문자표(pdf.js에 딸려 옴)
for (const [title, f] of [['pdf.js 표준 글꼴 — Liberation Fonts (SIL OFL 1.1)', 'vendor/pdfjs/standard_fonts/LICENSE_LIBERATION'], ['pdf.js 표준 글꼴 — Foxit', 'vendor/pdfjs/standard_fonts/LICENSE_FOXIT'], ['pdf.js 문자표(CMaps) — Adobe', 'vendor/pdfjs/cmaps/LICENSE']]) {
  try { out += `\n${'='.repeat(70)}\n${title}\n${'-'.repeat(70)}\n${fs.readFileSync(path.join(root, f), 'utf8').trim()}\n`; } catch { missing.push(f); }
}
fs.writeFileSync(path.join(root, 'vendor', 'THIRD-PARTY-NOTICES.txt'), out);
console.log('부품', pkgs.size, '개, 원문 없는 것:', missing.join(', ') || '없음', ', 크기', out.length);
