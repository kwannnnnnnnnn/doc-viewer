// 내 문서 뷰어 — 한글(HWP/HWPX)은 rhwp 편집기, PDF는 pdf.js. 파일은 휴대폰 안에서만 처리한다.
import { createEditor } from './vendor/rhwp-editor/index.js';
import { initExtras, restorePos } from './extras.js';
import * as extras from './extras.js';
import { IS_APP, appSave, appShare, appTakeIncoming, onIncoming, onBack, appExit, initAppLook, speech } from './native.js';

const $ = (id) => document.getElementById(id);
const state = { file: null, kind: null, editor: null, dirty: false, pdf: null, scale: 1, renderToken: 0 };

// ── 공통 ─────────────────────────────────────────
function toast(msg, ms = 2500) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}
function kindOf(name) {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.hwpx')) return 'hwpx';
  if (n.endsWith('.hwp')) return 'hwp';
  if (n.endsWith('.docx')) return 'docx';
  if (n.endsWith('.xlsx') || n.endsWith('.xls') || n.endsWith('.csv')) return 'xlsx';
  if (n.endsWith('.pptx')) return 'pptx';
  return null;
}
const OFFICE = new Set(['docx', 'xlsx', 'pptx']);
// 파일 속을 보고 형식 판별(이름에 확장자가 없거나 틀려도 열리게)
function bytesHas(u8, text, utf16 = false) {
  const pat = [];
  for (const ch of text) { pat.push(ch.charCodeAt(0)); if (utf16) pat.push(0); }
  const first = pat[0], n = u8.length - pat.length;
  outer: for (let i = 0; i <= n; i++) {
    if (u8[i] !== first) continue;
    for (let j = 1; j < pat.length; j++) if (u8[i + j] !== pat[j]) continue outer;
    return true;
  }
  return false;
}
// zip 안의 파일 이름 목록(중앙 목록 → 안 되면 각 항목 머리) — 파일 전체에서 글자를 찾으면
// 압축된 그림 속에 우연히 'xl/' 같은 글자가 있어 한글(HWPX)을 엑셀로 잘못 보는 일이 생긴다(12-14 실제 사고)
function zipNames(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), dec = new TextDecoder('utf-8');
  const names = [];
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) !== 0x06054b50) continue;
    const count = dv.getUint16(i + 10, true); let at = dv.getUint32(i + 16, true);
    if (at === 0xffffffff || at >= u8.length) break;
    for (let k = 0; k < count && at + 46 <= u8.length && dv.getUint32(at, true) === 0x02014b50; k++) {
      const n = dv.getUint16(at + 28, true), e = dv.getUint16(at + 30, true), c = dv.getUint16(at + 32, true);
      names.push(dec.decode(u8.subarray(at + 46, at + 46 + n)));
      at += 46 + n + e + c;
    }
    break;
  }
  if (names.length) return names;
  for (let i = 0; i + 30 < u8.length; i++) {          // 목록이 없거나 잘린 zip: 항목 머리(PK\3\4)마다 이름 읽기
    if (u8[i] !== 0x50 || u8[i + 1] !== 0x4B || u8[i + 2] !== 3 || u8[i + 3] !== 4) continue;
    const n = dv.getUint16(i + 26, true);
    if (n > 0 && n < 512 && i + 30 + n <= u8.length) names.push(dec.decode(u8.subarray(i + 30, i + 30 + n)));
  }
  return names;
}
function zipKind(u8) {
  const names = zipNames(u8);
  const has = (p) => names.some((n) => n.startsWith(p));
  const office = names.includes('[Content_Types].xml');
  if (office && has('word/')) return 'docx';
  if (office && has('xl/')) return 'xlsx';
  if (office && has('ppt/')) return 'pptx';
  if (names.some((n) => /^contents\//i.test(n)) || names.includes('version.xml')) return 'hwpx';
  if (names.includes('content.xml')) {                 // 오픈오피스(ODF): 표 계산(ods)만 엑셀 보기로 열 수 있음
    return bytesHas(u8.subarray(0, 200), 'opendocument.spreadsheet') ? 'xlsx' : 'odf';
  }
  if (has('word/')) return 'docx';
  if (has('xl/')) return 'xlsx';
  if (has('ppt/')) return 'pptx';
  return 'zip';                                        // 속으로 못 정함 → 이름(확장자)으로
}
// 옛 형식 묶음(CFB: hwp·xls·doc·ppt)의 맨 위 항목 이름들. 글 속에 'Book' 같은 글자가 있어도
// 헷갈리지 않게 실제 목록(디렉터리)을 따라 읽는다. 못 읽으면 null.
function cfbNames(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), BAD = 0xFFFFFFFA;
  const ss = 1 << dv.getUint16(0x1E, true);
  if (ss !== 512 && ss !== 4096) return null;
  const sec = (id) => (id + 1) * ss;
  const fat = [];                                     // FAT가 든 구역 번호(머리 109개 + DIFAT 사슬)
  for (let i = 0; i < 109; i++) { const id = dv.getUint32(0x4C + i * 4, true); if (id < BAD) fat.push(id); }
  for (let d = dv.getUint32(0x44, true), g = 0; d < BAD && g < 10000 && sec(d) + ss <= u8.length; g++) {
    for (let i = 0; i < ss / 4 - 1; i++) { const id = dv.getUint32(sec(d) + i * 4, true); if (id < BAD) fat.push(id); }
    d = dv.getUint32(sec(d) + ss - 4, true);
  }
  const per = ss / 4;
  const next = (id) => { const f = fat[Math.floor(id / per)]; const at = f === undefined ? -1 : sec(f) + (id % per) * 4; return at >= 0 && at + 4 <= u8.length ? dv.getUint32(at, true) : 0xFFFFFFFE; };
  const ents = [];
  for (let id = dv.getUint32(0x30, true), g = 0; id < BAD && g < 100000 && sec(id) + ss <= u8.length; g++, id = next(id)) {
    for (let o = 0; o < ss; o += 128) ents.push(sec(id) + o);
  }
  if (!ents.length) return null;
  const nameAt = (p) => { const n = dv.getUint16(p + 64, true); let t = ''; if (n >= 2 && n <= 64) for (let i = 0; i < n - 2; i += 2) t += String.fromCharCode(dv.getUint16(p + i, true)); return t; };
  const names = new Set(), seen = new Set(), stack = [dv.getUint32(ents[0] + 76, true)];
  while (stack.length) {                              // 뿌리 아래 항목(좌우 형제 나무)만
    const k = stack.pop(); if (k >= ents.length || seen.has(k)) continue; seen.add(k);
    names.add(nameAt(ents[k])); stack.push(dv.getUint32(ents[k] + 68, true), dv.getUint32(ents[k] + 72, true));
  }
  return names.size ? names : null;
}
function cfbKind(u8) {
  let names = null;
  try { names = cfbNames(u8); } catch {}
  const has = names ? (n) => names.has(n) : (n) => bytesHas(u8, n, true); // 목록을 못 읽으면 예전 방식
  if (has('EncryptedPackage')) return 'encrypted';
  if (has('FileHeader')) return 'hwp';
  if (has('Workbook') || has('Book')) return 'xls';
  if (has('WordDocument')) return 'doc';
  if (has('PowerPoint Document')) return 'ppt';
  return 'cfb';
}
function sniffBytes(u8) {
  if (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return 'pdf';
  if (u8[0] === 0x50 && u8[1] === 0x4B) return zipKind(u8);
  if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return cfbKind(u8);
  return null;
}
// 속으로 묶음 종류까지만 알면 이름(확장자)을 따르고, 그것도 없으면 한글로 본다
function resolveKind(kind, name) {
  const byName = kindOf(name);
  if (kind === 'zip') return ['docx', 'xlsx', 'pptx', 'hwpx'].includes(byName) ? byName : 'hwpx';
  if (kind === 'cfb') return byName === 'xlsx' ? 'xls' : 'hwp';
  return kind;
}
async function sniffKind(file) {
  const u8 = new Uint8Array(await file.arrayBuffer());
  const inside = resolveKind(sniffBytes(u8), file.name);
  const byName = kindOf(file.name);
  if (inside === 'encrypted' || inside === 'doc' || inside === 'ppt' || inside === 'odf') return inside;
  if (byName === 'xlsx' && /\.csv$/i.test(file.name)) return 'xlsx';
  return inside || byName;
}
function askPassword(msg) {
  const pw = prompt(msg || '암호가 걸린 문서예요. 암호를 넣어 주세요.');
  if (pw === null) throw new Error('암호 입력을 취소했어요.');
  return pw;
}
// 워드·엑셀·파워포인트 암호 풀기(휴대폰 안에서만)
let officeCrypto = null;
async function decryptOffice(file) {
  officeCrypto ??= await import('./vendor/office/officecrypto.mjs');
  const u8 = new Uint8Array(await file.arrayBuffer());
  let msg = '암호가 걸린 문서예요. 암호를 넣어 주세요.';
  for (let i = 0; i < 3; i++) {
    const pw = askPassword(msg);
    toast('암호 푸는 중… (휴대폰에선 10~20초)', 60000);
    await new Promise((r) => setTimeout(r, 50));
    try { const out = await officeCrypto.decrypt(u8, pw); $('toast').hidden = true; return new File([out], file.name, { type: file.type }); }
    catch { $('toast').hidden = true; msg = '암호가 틀렸어요. 다시 넣어 주세요.'; }
  }
  throw new Error('암호가 맞지 않아요.');
}
function show(view) {
  for (const id of ['home', 'pdfView', 'hwpView', 'officeView']) $(id).hidden = id !== view;
  const inDoc = view !== 'home';
  $('btnHome').hidden = !inDoc;
  $('btnShare').hidden = !inDoc;
  $('btnSave').hidden = !inDoc;
  $('btnEdit').hidden = true;
  if (state.drawPending) state.drawPending.cancel();
  $('drawBar').hidden = true;
  if (!inDoc) { $('title').textContent = '내 문서 뷰어'; state.file = null; state.kind = null; }
}

// ── 최근 파일(IndexedDB, 최대 10개) ───────────────
const DB = 'doc-viewer', STORE = 'recent';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'name' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode); const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error);
  });
}
async function saveRecent(file) {
  try {
    await tx('readwrite', (s) => s.put({ name: file.name, blob: file, at: Date.now(), size: file.size }));
    const all = await tx('readonly', (s) => s.getAll());
    all.sort((a, b) => b.at - a.at);
    for (const old of all.slice(10)) await tx('readwrite', (s) => s.delete(old.name));
  } catch { /* 저장 공간 부족 등은 무시 */ }
  renderRecent();
}
async function renderRecent() {
  let all = [];
  try { all = await tx('readonly', (s) => s.getAll()); } catch {}
  all.sort((a, b) => b.at - a.at);
  $('recentBox').hidden = all.length === 0;
  const ul = $('recent'); ul.innerHTML = '';
  for (const r of all) {
    const li = document.createElement('li');
    const icon = { pdf: '📕', xlsx: '📗', pptx: '📙', docx: '📘', hwp: '📄', hwpx: '📄' }[kindOf(r.name)] || '📄';
    const d = new Date(r.at);
    li.innerHTML = `<span>${icon}</span><span class="name"></span><span class="meta">${d.getMonth() + 1}.${d.getDate()}.</span><button class="del" title="목록에서 지우기">✕</button>`;
    li.querySelector('.name').textContent = r.name;
    li.addEventListener('click', (e) => {
      if (e.target.classList.contains('del')) { e.stopPropagation(); tx('readwrite', (s) => s.delete(r.name)).then(renderRecent); return; }
      openFile(new File([r.blob], r.name, { type: r.blob.type }));
    });
    ul.appendChild(li);
  }
}

// ── 파일 열기 ─────────────────────────────────────
async function openFile(file) {
  const mb = Math.round(file.size / 1048576);
  if (mb > 200 && !confirm(`아주 큰 파일(${mb}MB)이에요. 휴대폰에서는 1분 넘게 걸리거나 앱이 꺼질 수 있어요. 열어 볼까요?`)) return;
  let kind;
  try {
    kind = await sniffKind(file);
    if (kind === 'encrypted' || (kind === 'xls' && await isEncryptedXls(file))) {
      file = await decryptOffice(file);
      kind = resolveKind(sniffBytes(new Uint8Array(await file.arrayBuffer())), file.name);
    }
  } catch (err) { toast(err?.message || String(err), 4000); return; }
  if (kind === 'doc' || kind === 'ppt') { toast('옛 형식(doc·ppt)은 아직 못 열어요. 워드·파워포인트에서 docx·pptx로 저장하면 열려요.', 6000); return; }
  if (kind === 'odf') { toast('오픈오피스 문서(odt·odp)는 아직 못 열어요. 표 계산(ods)은 열려요.', 6000); return; }
  if (!kind || kind === 'encrypted') {
    toast(kindOf(file.name) ? '열 수 없는 파일이에요. 회사 보안(DRM)이 걸렸거나 파일이 깨진 것 같아요. 보안 파일은 회사 PC에서만 열려요.'
      : '한글·PDF·워드(docx)·엑셀(xlsx·xls·csv)·파워포인트(pptx)만 열 수 있어요.', 6000);
    return;
  }
  const ext = kind;                                   // 옛 엑셀(xls)은 보기는 엑셀로, 이름은 .xls 그대로
  if (kind === 'xls') kind = 'xlsx';
  let name = file.name;
  if (kindOf(name) !== kind) name = (name || '문서').replace(/\.[a-z0-9]{2,5}$/i, '') + '.' + ext;
  if (name !== file.name) file = new File([file], name, { type: file.type });
  state.file = file; state.file0 = file; state.kind = kind; state.dirty = false;
  Object.assign(state, { xlEditing: false, docEditing: false, exportEdited: null, xlEdits: new Map(), docx: null, hscale: 1 });
  $('hwpPages').style.removeProperty('--hs'); $('officeBody').classList.remove('editing'); $('findBar').hidden = true;
  if (speech.speaking) speech.stop();
  $('title').textContent = file.name;
  if (mb <= 150) saveRecent(file); // 너무 큰 파일은 최근 목록(휴대폰 저장 공간)에 넣지 않음
  try {
    if (kind === 'pdf') await openPdf(file);
    else if (OFFICE.has(kind)) await openOffice(file, kind);
    else await openHwp(file);
    restorePos();
  } catch (err) {
    console.error(err);
    const m = String(err?.message || err);
    if (/drm|fasoo|softcamp|markany|unsupported file|not a zip|corrupt/i.test(m)) toast('열 수 없는 파일이에요. 회사 보안(DRM)이 걸린 파일은 회사 PC에서만 열려요.', 6000);
    else toast('파일을 열지 못했어요: ' + m, 6000);
  }
}
async function isEncryptedXls(file) {
  try { officeCrypto ??= await import('./vendor/office/officecrypto.mjs'); return await officeCrypto.isEncrypted(new Uint8Array(await file.arrayBuffer())); }
  catch { return false; }
}

// ── PDF (pdf.js) ─────────────────────────────────
let pdfjs = null;
function modernJs() {
  try {
    return typeof Uint8Array.prototype.toHex === 'function' && typeof Map.prototype.getOrInsertComputed === 'function'
      && typeof Math.sumPrecise === 'function' && typeof Promise.try === 'function' && typeof Uint8Array.fromBase64 === 'function'
      && typeof Iterator === 'function' && typeof Iterator.prototype.toArray === 'function' && typeof Set.prototype.intersection === 'function'
      && typeof Float16Array === 'function' && typeof ArrayBuffer.prototype.transferToFixedLength === 'function';
  } catch { return false; }
}
async function loadPdfJs() {
  if (pdfjs) return pdfjs;
  // 새 pdf.js는 최신 브라우저 기능을 바로 쓴다 → 웹 화면 부품이 옛 판인 휴대폰(옛 안드로이드·옛 iOS)은 legacy 판으로
  const dir = modernJs() ? 'vendor/pdfjs/' : 'vendor/pdfjs/legacy/';
  pdfjs = await import('./' + dir + 'pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./' + dir + 'pdf.worker.min.mjs', import.meta.url).href;
  return pdfjs;
}
async function openPdf(file) {
  show('pdfView');
  const lib = await loadPdfJs();
  if (state.pdf) { const old = state.pdf; state.pdf = null; try { (old.loadingTask?.destroy || old.destroy)?.call(old.loadingTask || old); } catch {} }
  const data = new Uint8Array(await file.arrayBuffer());
  state.pdfPw = null;
  const task = lib.getDocument({
    data,
    cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href, cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
  });
  task.onPassword = (update, reason) => {
    const pw = prompt(reason === 2 ? '암호가 틀렸어요. 다시 넣어 주세요.' : '암호가 걸린 PDF예요. 암호를 넣어 주세요.');
    if (pw === null) task.destroy(); else { state.pdfPw = pw; update(pw); } // 고칠 때(쪽 돌리기 등) 다시 씀
  };
  state.pdf = await task.promise;
  state.scale = 1;
  await layoutPdf();
}
async function layoutPdf() {
  const pdf = state.pdf; if (!pdf) return;
  const token = ++state.renderToken;
  const box = $('pdfPages'); box.innerHTML = '';
  const width = Math.min(box.clientWidth - 16, 1000) * state.scale;
  $('zoomLabel').textContent = Math.round(state.scale * 100) + '%';
  // 첫 쪽 크기로 모든 쪽 자리를 먼저 잡아 바로 보여 주고(쪽이 수백 개여도), 크기가 다른 쪽은 뒤에서 고친다
  const v1 = (await pdf.getPage(1)).getViewport({ scale: 1 });
  if (token !== state.renderToken) return;
  const divs = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const div = document.createElement('div');
    div.className = 'page'; div.dataset.n = i;
    div.style.width = width + 'px'; div.style.height = (width * v1.height / v1.width) + 'px';
    box.appendChild(div); divs.push(div);
  }
  drawVisible();
  fixPdfSizes(pdf, token, divs, v1, width).catch(() => {}); // 기다리지 않음(다른 파일을 열면 멈춤)
}
async function fixPdfSizes(pdf, token, divs, v1, width) {
  const box = $('pdfPages');
  for (let i = 2; i <= pdf.numPages; i++) {
    if (token !== state.renderToken) return;
    const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
    if (token !== state.renderToken) return;
    if (Math.abs(vp.height / vp.width - v1.height / v1.width) > 0.005) {
      const before = box.scrollTop, aboveView = divs[i - 1].offsetTop < before;
      const oldH = divs[i - 1].offsetHeight, newH = width * vp.height / vp.width;
      divs[i - 1].style.height = newH + 'px';
      if (aboveView) box.scrollTop = before + (newH - oldH); // 보고 있는 자리가 밀리지 않게
    }
  }
}
// 화면 근처(위아래 한 화면)에 있는 쪽만 그린다
function drawVisible() {
  const box = $('pdfPages'), token = state.renderToken;
  const top = box.scrollTop - box.clientHeight, bottom = box.scrollTop + box.clientHeight * 2;
  let current = 1;
  for (const div of box.querySelectorAll('.page')) {
    const y = div.offsetTop, h = div.offsetHeight;
    if (y <= box.scrollTop + box.clientHeight / 2) current = +div.dataset.n;
    if (!div.dataset.drawn && y + h >= top && y <= bottom) { div.dataset.drawn = '1'; drawPage(div, token).catch((e) => console.warn('쪽 그리기', e)); }
  }
  if (state.pdf) $('pageLabel').textContent = `${current} / ${state.pdf.numPages}쪽`;
}
let scrollTimer = 0;
$('pdfPages').addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(drawVisible, 80); }, { passive: true });
async function drawPage(div, token) {
  const page = await state.pdf.getPage(+div.dataset.n);
  if (token !== state.renderToken) return;
  const cssW = parseFloat(div.style.width);
  const vp1 = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const vp = page.getViewport({ scale: (cssW / vp1.width) * dpr });
  const newH = cssW * vp1.height / vp1.width, box = $('pdfPages');
  if (Math.abs(newH - div.offsetHeight) > 1) { // 첫 쪽과 크기가 다른 쪽: 높이를 맞추되 보던 자리는 그대로
    const above = div.offsetTop < box.scrollTop, d = newH - div.offsetHeight;
    div.style.height = newH + 'px'; if (above) box.scrollTop += d;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  div.appendChild(canvas);
  try { await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise; }
  catch (e) { if (!/cancel/i.test(String(e?.message || e))) throw e; return; } // 다른 파일을 열어 그리기가 취소된 경우
  if (token !== state.renderToken) return;
  // 글자 층(투명): 길게 눌러 글자 고르기·복사
  try {
    const tvp = page.getViewport({ scale: cssW / vp1.width });
    div.style.setProperty('--scale-factor', tvp.scale); div.style.setProperty('--user-unit', 1); div.style.setProperty('--total-scale-factor', tvp.scale);
    const tl = document.createElement('div'); tl.className = 'textLayer'; div.appendChild(tl);
    await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: tvp }).render();
  } catch (e) { console.warn('글자 층 실패', e); }
}
function zoom(f) {
  const box = $('pdfPages');
  const ratio = box.scrollTop / Math.max(1, box.scrollHeight);
  state.scale = Math.min(4, Math.max(0.5, state.scale * f));
  layoutPdf().then(() => { box.scrollTop = ratio * box.scrollHeight; });
}

// ── 워드·엑셀·파워포인트 (보기 전용) ───────────────
const loaded = {};
function loadScript(src) {
  return loaded[src] ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error(src + ' 불러오기 실패'));
    document.head.appendChild(s);
  });
}
async function openOffice(file, kind) {
  show('officeView');
  const body = $('officeBody'); body.innerHTML = ''; body.classList.remove('reflow'); $('sheetTabs').hidden = true;
  const buf = await file.arrayBuffer();
  const width = body.clientWidth;
  if (kind === 'docx') {
    await loadScript('vendor/office/jszip.min.js');
    await loadScript('vendor/office/docx-preview.min.js');
    const box = document.createElement('div'); body.appendChild(box);
    await window.docx.renderAsync(buf, box, null, { inWrapper: true, breakPages: true, experimental: true });
    // 그린 뒤 실제 폭(세로 막대 포함)으로 맞춘다
    state.fitDocx = () => {
      box.style.zoom = '';
      if (body.classList.contains('reflow')) return; // 읽기 모드: 글자 원래 크기로 폰 폭에 맞춰 줄바꿈
      const page = box.querySelector('section.docx'), full = Math.max(box.scrollWidth, (page?.offsetWidth || 0) + 16), cw = body.clientWidth;
      if (full > cw) box.style.zoom = String((cw - 6) / full);
    };
    body.classList.toggle('reflow', localStorage.getItem('docReflow') === '1');
    state.fitDocx();
  } else if (kind === 'xlsx') {
    await loadScript('vendor/office/xlsx.full.min.js');
    const u8 = new Uint8Array(buf);
    const isCsv = /\.csv$/i.test(file.name);
    const utf8 = (() => { try { new TextDecoder('utf-8', { fatal: true }).decode(u8); return true; } catch { return false; } })();
    let wb;
    try {
      wb = isCsv
        ? window.XLSX.read(new TextDecoder(utf8 ? 'utf-8' : 'euc-kr').decode(u8), { type: 'string', cellDates: true })
        : window.XLSX.read(u8, { type: 'array', cellDates: true });
    } catch (err) {
      if (isCsv || u8[0] !== 0x50) throw err;
      // zip 묶음이 특이한 엑셀(일부 기관 시스템이 만든 파일): JSZip으로 다시 묶어 한 번 더
      await loadScript('vendor/office/jszip.min.js');
      const again = await (await window.JSZip.loadAsync(u8)).generateAsync({ type: 'uint8array' });
      wb = window.XLSX.read(again, { type: 'array', cellDates: true });
    }
    const tabs = $('sheetTabs'); tabs.innerHTML = '';
    const showSheet = (name) => {
      for (const b of tabs.children) b.classList.toggle('on', b.textContent === name);
      state.xlSheet = name; state.xlWorkbook = wb;
      const ws = wb.Sheets[name];
      // 실제 값이 있는 칸까지만(빈 칸 수십만 개 때문에 휴대폰이 멈추는 것 막기), 최대 3000행·200열
      let maxR = 0, maxC = 0;
      for (const k of Object.keys(ws)) {
        if (k[0] === '!') continue;
        const a = window.XLSX.utils.decode_cell(k);
        if (a.r > maxR) maxR = a.r; if (a.c > maxC) maxC = a.c;
      }
      const cut = maxR >= 3000 || maxC >= 200;
      // 보기만 잘라서(원래 범위는 !fullref에 두어 저장할 때 다시 씀)
      if (ws['!ref'] && !ws['!fullref']) ws['!fullref'] = ws['!ref'];
      if (ws['!ref']) ws['!ref'] = window.XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.min(maxR, 2999), c: Math.min(maxC, 199) } });
      const html = window.XLSX.utils.sheet_to_html(ws, { editable: false }) + (cut ? '<p style="padding:8px">※ 너무 커서 앞 3000행·200열까지만 보여요.</p>' : '');
      body.innerHTML = html.replace(/<table/, '<table class="sheet"');
      // 고친 칸 다시 보이기 + 고치는 중이면 계속 고칠 수 있게
      for (const e of state.xlEdits.values()) if (e.sheet === name) { const td = body.querySelector(`td[id$="-${e.addr}"]`); if (td) td.textContent = e.text; }
      if (state.xlEditing) state.makeSheetEditable(name);
    };
    for (const name of wb.SheetNames) {
      const b = document.createElement('button'); b.textContent = name; b.onclick = () => showSheet(name); tabs.appendChild(b);
    }
    tabs.hidden = wb.SheetNames.length < 2;
    state.showSheet = showSheet;
    showSheet(wb.SheetNames[0]);
  } else if (kind === 'pptx') {
    await loadScript('vendor/office/pptx-preview.umd.js');
    await loadScript('vendor/office/jszip.min.js');
    // 슬라이드 가로세로 비율(16:9·4:3 등)은 파일에서 읽는다
    let ratio = 9 / 16;
    try {
      const x = await (await window.JSZip.loadAsync(buf)).file('ppt/presentation.xml')?.async('text');
      const m = x && /sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(x);
      if (m) ratio = +m[2] / +m[1];
    } catch {}
    // 컴퓨터 화면 크기(960)로 그린 뒤 휴대폰 폭에 맞게 줄인다 → 글자 줄바꿈이 원본과 같고 오른쪽이 잘리지 않음
    const W = 960;
    const box = document.createElement('div'); box.className = 'pptx-box'; body.appendChild(box);
    const viewer = window.pptxPreview.init(box, { width: W, height: Math.round(W * ratio), mode: 'list' });
    state.pptx = viewer;
    await viewer.preview(buf);
    box.style.zoom = String((Math.min(body.clientWidth, 1000) - 8) / W); // 세로 막대가 생긴 뒤 폭으로
    // 보기 부품이 표 칸 너비를 못 읽어 30px로 그린 표(칸 하나짜리 등)는 표 틀 너비에 맞게 늘린다(글자가 세로로 흩어지는 것 방지)
    for (const t of box.querySelectorAll('table')) {
      const frame = t.parentElement?.offsetWidth || 0, cur = t.offsetWidth;
      if (!frame || cur >= frame * 0.6) continue;
      for (const row of t.rows) for (const td of row.cells) {
        const w = parseFloat(td.style.width) || 0;
        td.style.width = w && cur ? (w * frame / cur) + 'px' : '';
      }
      t.style.width = frame + 'px';
    }
  }
}

// ── 한글: 빠른 보기(엔진만, 앱 안에 저장) + ✏️ 누를 때만 편집기 ──
let rhwpCore = null;
async function loadRhwpCore() {
  if (rhwpCore) return rhwpCore;
  let ctx = null, lastFont = '';
  globalThis.measureTextWidth = (font, text) => {
    if (!ctx) ctx = document.createElement('canvas').getContext('2d');
    if (font !== lastFont) { ctx.font = font; lastFont = font; }
    return ctx.measureText(text).width;
  };
  const mod = await import('./vendor/rhwp-core/rhwp.js');
  await mod.default({ module_or_path: new URL('./vendor/rhwp-core/rhwp_bg.wasm', import.meta.url) });
  return (rhwpCore = mod);
}
async function openHwp(file) {
  show('hwpView');
  $('editor').hidden = true; $('hwpPages').hidden = false; $('btnEdit').hidden = false;
  state.editing = false; state.dirty = false;
  const box = $('hwpPages'); box.innerHTML = ''; box.scrollTop = 0;
  const slow = setTimeout(() => toast('한글 엔진 준비 중… (처음 한 번만 오래 걸려요)', 60000), 800);
  try {
    const core = await loadRhwpCore();
    state.hdoc?.free?.();
    const bytes = new Uint8Array(await file.arrayBuffer());
    state.hwpPlain = null;
    try { state.hdoc = new core.HwpDocument(bytes); }
    catch (err) {
      if (!/암호|비밀번호|password|encrypt/i.test(String(err?.message || err))) throw err;
      clearTimeout(slow); $('toast').hidden = true;
      let msg = '암호가 걸린 한글 문서예요. 암호를 넣어 주세요.';
      for (let i = 0; ; i++) {
        const pw = askPassword(msg);
        try { state.hdoc = core.HwpDocument.openWithPassword(bytes, pw); break; }
        catch { if (i >= 2) throw new Error('암호가 맞지 않아요.'); msg = '암호가 틀렸어요. 다시 넣어 주세요.'; }
      }
      // 편집기로 넘길 때 쓸 암호 풀린 사본
      try { state.hwpPlain = state.kind === 'hwpx' ? state.hdoc.exportHwpx() : state.hdoc.exportHwp(); } catch {}
    }
  } finally { clearTimeout(slow); $('toast').hidden = true; }
  const n = state.hdoc.pageCount();
  for (let i = 0; i < n; i++) {
    let ratio = 297 / 210;
    try { const info = JSON.parse(state.hdoc.getPageInfo(i)); const w = info.width ?? info.pageWidth, h = info.height ?? info.pageHeight; if (w && h) ratio = h / w; } catch {}
    const div = document.createElement('div');
    div.className = 'hpage'; div.dataset.n = i; div.style.aspectRatio = String(1 / ratio);
    box.appendChild(div);
  }
  drawHwpVisible();
}
function drawHwpVisible() {
  const box = $('hwpPages'); if (!state.hdoc || box.hidden) return;
  const top = box.scrollTop - box.clientHeight, bottom = box.scrollTop + box.clientHeight * 2;
  for (const div of box.querySelectorAll('.hpage')) {
    if (div.dataset.drawn) continue;
    const y = div.offsetTop, h = div.offsetHeight;
    if (y + h >= top && y <= bottom) {
      div.dataset.drawn = '1';
      try { div.innerHTML = state.hdoc.renderPageSvg(+div.dataset.n); div.style.aspectRatio = ''; }
      catch (e) { div.textContent = '이 쪽을 그리지 못했어요: ' + (e?.message || e); }
    }
  }
}
// 한글 보기 화면은 글자를 한 자씩 따로 그려서, 복사하면 한 글자마다 줄이 바뀐다 → 같은 줄은 이어 붙여 복사
$('hwpPages').addEventListener('copy', (e) => {
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const rg = sel.getRangeAt(0);
  const els = [...$('hwpPages').querySelectorAll('svg text')].filter((t) => rg.intersectsNode(t));
  if (els.length < 2) return;
  let out = '', lastY = null, lastRight = null;
  for (const t of els) {
    const r = t.getBoundingClientRect(), h = r.height || 10;
    if (lastY !== null && Math.abs(r.top - lastY) > h * 0.6) out += '\n';
    else if (lastRight !== null && r.left - lastRight > h * 0.3) out += ' ';
    out += t.textContent; lastY = r.top; lastRight = r.right;
  }
  e.clipboardData.setData('text/plain', out); e.preventDefault();
});
let hwpScrollTimer = 0;
$('hwpPages').addEventListener('scroll', () => { clearTimeout(hwpScrollTimer); hwpScrollTimer = setTimeout(drawHwpVisible, 60); }, { passive: true });

async function startEdit() {
  if (!state.file || state.editing) return;
  $('btnEdit').hidden = true; $('hwpPages').hidden = true; $('editor').hidden = false;
  state.editing = true; state.editorReady = false;
  toast('편집기를 불러오는 중… (20~40초)', 120000);
  if (!navigator.onLine) {
    toast('한글 고치기는 인터넷이 있어야 해요(편집기를 인터넷에서 불러와요). 보기·저장·공유는 인터넷 없이 돼요.', 6000);
    state.editing = false; $('editor').hidden = true; $('hwpPages').hidden = false; $('btnEdit').hidden = false;
    return;
  }
  const load = async () => {
    if (!state.editor) {
      state.editor = await createEditor('#editor', { width: '100%', height: '100%' });
      state.editor.onDocumentChanged?.(() => { state.dirty = true; });
    }
    const bytes = state.hwpPlain || new Uint8Array(await state.file.arrayBuffer());
    await state.editor.loadFile(bytes, state.file.name, { skipUnsavedGuard: true });
  };
  try {
    try { await load(); }
    catch (e1) { // 화면이 잠깐 가려졌을 때 등 첫 쪽을 못 그리면 편집기를 새로 만들어 한 번 더
      console.warn('편집기 다시 시도', e1);
      try { state.editor?.destroy?.(); } catch {}
      state.editor = null; $('editor').innerHTML = '';
      await load();
    }
    if (state.hwpPlain) toast('암호를 푼 사본을 고쳐요. 저장하면 암호 없이 저장돼요.', 5000);
    else $('toast').hidden = true;
    state.dirty = false; state.editorReady = true;
    // 편집기는 사람이 글자를 고칠 때 알려 주지 않아서, 고친 상태(isDirty)를 자주 물어본다 → 저장 안 하고 나가면 경고
    clearInterval(state.dirtyTimer);
    state.dirtyTimer = setInterval(async () => {
      if (!state.editing || !state.editor) { clearInterval(state.dirtyTimer); return; }
      try { const c = await state.editor.commands.context(); if (state.editing) state.dirty = !!c.isDirty; } catch {}
    }, 1500);
    if (IS_APP && !localStorage.getItem('tipBlock')) { localStorage.setItem('tipBlock', '1'); toast('블록 지정: 글자를 길게 누른 뒤 끌어요. 길게 눌렀다 떼면 낱말이 잡혀요.', 6000); }
  } catch (e) {
    toast('편집기를 열지 못했어요(인터넷 확인): ' + (e?.message || e), 5000);
    state.editing = false; $('editor').hidden = true; $('hwpPages').hidden = false; $('btnEdit').hidden = false;
  }
}
$('btnEdit').addEventListener('click', startEdit);

// ── 지금 파일(고친 내용 포함) 꺼내기 ───────────────
async function currentFile() {
  if (state.drawPending) await state.drawPending.apply(); // 형광펜·손글씨를 칠하던 중이면 먼저 문서에 넣기
  const f = state.file;
  if (!f) return null;
  if (state.dirty && state.exportEdited) return state.exportEdited();
  if ((state.kind === 'hwp' || state.kind === 'hwpx') && state.editing) {
    if (!state.editor || !state.editorReady) throw new Error('편집기가 아직 불러오는 중이에요. 다 열린 뒤에 눌러 주세요.');
    const bytes = state.kind === 'hwpx' ? await state.editor.exportHwpx() : await state.editor.exportHwp();
    if (!bytes || !bytes.length) throw new Error('편집기에서 문서를 꺼내지 못했어요. 다시 눌러 주세요.');
    return new File([bytes], f.name, { type: state.kind === 'hwpx' ? 'application/hwp+zip' : 'application/x-hwp' });
  }
  return f;
}

// ── 공유(보내기) ──────────────────────────────────
async function shareCurrent() {
  let file;
  try {
    file = await currentFile();
    if (!file) return;
    // 안드로이드 앱: 형식 제한 없이 바로 공유 창(카톡 등)
    if (IS_APP) { await appShare(file); return; }
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name }); return; }
      catch (err) { if (err?.name === 'AbortError') return; /* 크롬이 막으면(Permission denied) 아래 다른 방법으로 */ }
    }
    // 휴대폰 크롬은 PDF·사진 등만 공유를 허락하고 한글·엑셀·워드·PPT 파일은 막는다
    if ((state.kind === 'hwp' || state.kind === 'hwpx') && confirm('휴대폰 크롬은 한글 파일을 바로 공유하지 못하게 막아요.\n(안드로이드 앱을 깔면 바로 공유돼요. 첫 화면 초록 단추)\n\n[확인] PDF로 바꿔서 공유\n[취소] 휴대폰에 저장(카톡에서 파일 첨부로 보내기)')) {
      const pdf = await hwpToPdf(file);
      try { if (navigator.canShare?.({ files: [pdf] })) { await navigator.share({ files: [pdf], title: pdf.name }); return; } }
      catch (err) { if (err?.name === 'AbortError') return; }
      downloadFile(pdf); return;
    }
    downloadFile(file);
    toast('휴대폰 크롬은 이 형식을 바로 공유하지 못해요. 다운로드 폴더에 저장했으니 카톡에서 📎 → 파일로 보내 주세요. (안드로이드 앱을 깔면 바로 공유돼요)', 8000);
  } catch (err) {
    if (err?.name !== 'AbortError') toast('공유하지 못했어요: ' + (err?.message || err), 4000);
  }
}
function downloadFile(file) {
  if (IS_APP) { appSave(file).then((r) => toast(`다운로드 폴더에 「${r?.name || file.name}」(으)로 저장했어요.`, 3500)).catch((e) => toast('저장하지 못했어요: ' + (e?.message || e), 4000)); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// 한글 → PDF(쪽 그림을 이어 붙임)
async function hwpToPdf(file) {
  toast('PDF로 바꾸는 중…', 60000);
  await loadScript('vendor/office/pdf-lib.min.js');
  // 편집기에서 고쳤으면 고친 파일을 다시 읽어서 그린다(보기 화면은 고치기 전 내용)
  const hd = file && file !== state.file0 && state.editing ? new (await loadRhwpCore()).HwpDocument(new Uint8Array(await file.arrayBuffer())) : state.hdoc;
  const L = window.PDFLib, doc = await L.PDFDocument.create();
  for (let i = 0; i < hd.pageCount(); i++) {
    const svg = hd.renderPageSvg(i);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image(); img.src = url; await img.decode();
    const w = img.naturalWidth || 794, h = img.naturalHeight || 1123, k = 2;
    const c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    const jpg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const im = await doc.embedJpg(await jpg.arrayBuffer());
    const pw = w * 0.75, ph = h * 0.75;
    doc.addPage([pw, ph]).drawImage(im, { x: 0, y: 0, width: pw, height: ph });
  }
  if (hd !== state.hdoc) hd.free?.();
  $('toast').hidden = true;
  return new File([await doc.save()], state.file.name.replace(/\.hwpx?$/i, '') + '.pdf', { type: 'application/pdf' });
}
async function saveCurrent() {
  try {
    const file = await currentFile();
    if (!file) return;
    let msg = '다운로드 폴더에 저장했어요.';
    if (IS_APP) {
      const r = await appSave(file);
      msg = `다운로드 폴더에 「${r?.name || file.name}」${r?.overwritten ? '(으)로 덮어' : '(으)로'} 저장했어요.`;
    } else downloadFile(file);
    if (file !== state.file) { state.file = file; state.editor?.notifySaved?.(file.name)?.catch?.(() => {}); }
    saveRecent(file);
    state.dirty = false;
    toast(msg, 3500);
  } catch (err) { toast('저장하지 못했어요: ' + (err?.message || err), 4000); }
}

// ── 공유(받기): 서비스워커가 넣어 둔 파일 꺼내기 ─────
async function takeSharedFile() {
  const params = new URLSearchParams(location.search);
  if (!params.has('shared')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open('shared-files');
    const res = await cache.match('shared-file');
    if (!res) {
      const diag = await cache.match('shared-diag');
      const what = diag ? await diag.text() : '기록 없음';
      await cache.delete('shared-diag');
      alert('카톡이 파일을 넘겨주지 않았어요.\n\n고치는 법: 홈 화면의 "문서뷰어" 앱을 길게 눌러 삭제한 뒤, 크롬에서 주소를 다시 열고 ⋮ → "앱 설치"로 다시 깔아 주세요. (휴대폰은 처음 설치할 때 정한 파일 종류만 받아요. 그 뒤에 엑셀·워드를 추가해서 생긴 문제예요.)\n\n그동안은 카톡에서 파일을 "저장"한 뒤 앱의 📂로 여세요.\n\n[받은 것] ' + what);
      return;
    }
    const name = decodeURIComponent(res.headers.get('x-file-name') || '공유문서');
    const blob = await res.blob();
    await cache.delete('shared-file');
    openFile(new File([blob], name, { type: blob.type }));
  } catch (err) { toast('공유 파일 열기 실패: ' + (err?.message || err), 4000); }
}

// ── 연결 ─────────────────────────────────────────
const pick = () => $('fileInput').click();
$('btnOpen').onclick = pick; $('bigOpen').onclick = pick;
$('fileInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
const unsaved = () => state.dirty || !!state.drawPending?.touched();
$('btnHome').onclick = () => {
  if (unsaved() && !confirm('고친 내용이 저장되지 않았어요. 그래도 나갈까요?')) return;
  state.dirty = false; show('home'); renderRecent();
};
$('btnShare').onclick = shareCurrent;
$('btnSave').onclick = saveCurrent;
$('zoomIn').onclick = () => zoom(1.25);
$('zoomOut').onclick = () => zoom(0.8);
window.addEventListener('beforeunload', (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

initExtras({ state, toast, openFile, loadScript, zoomPdf: zoom, reopenPdf: openPdf, redraw: () => { drawVisible(); drawHwpVisible(); } });
window.__docViewer = state; // 문제 확인용
const APP_VERSION = 'v16';
if ($('ver')) $('ver').textContent = '판 ' + APP_VERSION + (IS_APP ? ' · 앱' : '');
if ('serviceWorker' in navigator && location.hostname !== 'localhost' && !IS_APP) {
  // 새 판이 들어오면(고치는 중이 아니면) 한 번 새로 불러와 바로 새 판으로
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !state.dirty && !sessionStorage.getItem('reloaded')) { sessionStorage.setItem('reloaded', '1'); location.reload(); }
  });
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
}
renderRecent();

// ── 안드로이드 앱(카톡 '열기'·'공유'로 받기, 뒤로 가기) ─────
async function takeAppFile() {
  try {
    const f = await appTakeIncoming();
    if (!f) return;
    if (f === 'notFile') { toast('파일이 아니라서 열 수 없어요. 카톡에서 파일을 길게 눌러 "공유"하거나 "열기"로 보내 주세요.', 6000); return; }
    if (unsaved() && !confirm('고친 내용이 저장되지 않았어요. 새로 받은 파일을 열까요?')) return;
    state.dirty = false;
    if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name)) { await extras.imagesToPdf([f]); return; }
    await openFile(f);
  } catch (err) { toast(err?.message || String(err), 4000); }
}
if (IS_APP) {
  initAppLook();
  document.querySelector('#home .hint').innerHTML = '카톡에서 파일을 <b>열기</b> 또는 <b>공유 → 문서뷰어</b>로 보내면 바로 열립니다.<br>광고·로그인 없음 · 파일은 휴대폰 안에서만 열립니다.';
  $('fileInput').removeAttribute('accept'); // 앱에선 모든 파일을 보여 주고 속을 보고 판별(한글 파일이 회색으로 막히지 않게)
  $('mergeInput').removeAttribute('accept');
  onIncoming(takeAppFile);
  takeAppFile();
  onBack(() => {
    if (!$('menu').hidden) { $('menu').hidden = true; return; }
    if (state.drawPending) {
      if (!state.drawPending.touched()) state.drawPending.cancel();
      else if (confirm('칠한 것을 문서에 넣을까요?\n[확인] 넣기   [취소] 버리기')) state.drawPending.apply().catch(() => {});
      else state.drawPending.cancel();
      return;
    }
    if (!$('findBar').hidden) { $('findClose').click(); return; }
    if (state.file) { $('btnHome').click(); return; }
    appExit();
  });
} else {
  if (/Android/i.test(navigator.userAgent) && $('getApp')) $('getApp').hidden = false;
  takeSharedFile();
}
