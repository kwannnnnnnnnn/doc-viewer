// 내 문서 뷰어 — 한글(HWP/HWPX)은 rhwp 편집기, PDF는 pdf.js. 파일은 휴대폰 안에서만 처리한다.
import { createEditor } from './vendor/rhwp-editor/index.js';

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
async function sniffKind(file) {
  const k = kindOf(file.name);
  if (k) return k;
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return 'pdf';          // %PDF
  if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0) return 'hwp';          // OLE(HWP 5.0)
  if (head[0] === 0x50 && head[1] === 0x4B) return 'hwpx';                                                 // ZIP(HWPX)
  return null;
}
function show(view) {
  for (const id of ['home', 'pdfView', 'hwpView', 'officeView']) $(id).hidden = id !== view;
  const inDoc = view !== 'home';
  $('btnHome').hidden = !inDoc;
  $('btnShare').hidden = !inDoc;
  $('btnSave').hidden = !inDoc;
  $('btnEdit').hidden = true;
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
    const icon = kindOf(r.name) === 'pdf' ? '📕' : '📘';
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
  const kind = await sniffKind(file);
  if (!kind) { toast('한글·PDF·워드(docx)·엑셀(xlsx·xls·csv)·파워포인트(pptx)만 열 수 있어요. 옛 형식 doc·ppt는 안 돼요.', 5000); return; }
  let name = file.name;
  if (!kindOf(name)) name = (name || '문서') + '.' + kind;
  if (name !== file.name) file = new File([file], name, { type: file.type });
  state.file = file; state.kind = kind; state.dirty = false;
  $('title').textContent = file.name;
  saveRecent(file);
  try {
    if (kind === 'pdf') await openPdf(file);
    else if (OFFICE.has(kind)) await openOffice(file, kind);
    else await openHwp(file);
  } catch (err) {
    console.error(err);
    toast('파일을 열지 못했어요: ' + (err?.message || err), 5000);
  }
}

// ── PDF (pdf.js) ─────────────────────────────────
let pdfjs = null;
async function loadPdfJs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  return pdfjs;
}
async function openPdf(file) {
  show('pdfView');
  const lib = await loadPdfJs();
  if (state.pdf) { state.pdf.destroy(); state.pdf = null; }
  const data = new Uint8Array(await file.arrayBuffer());
  state.pdf = await lib.getDocument({
    data,
    cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href, cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
  }).promise;
  state.scale = 1;
  await layoutPdf();
}
async function layoutPdf() {
  const pdf = state.pdf; if (!pdf) return;
  const token = ++state.renderToken;
  const box = $('pdfPages'); box.innerHTML = '';
  const width = Math.min(box.clientWidth - 16, 1000) * state.scale;
  $('zoomLabel').textContent = Math.round(state.scale * 100) + '%';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    if (token !== state.renderToken) return;
    const vp = page.getViewport({ scale: 1 });
    const div = document.createElement('div');
    div.className = 'page'; div.dataset.n = i;
    div.style.width = width + 'px'; div.style.height = (width * vp.height / vp.width) + 'px';
    box.appendChild(div);
  }
  drawVisible();
}
// 화면 근처(위아래 한 화면)에 있는 쪽만 그린다
function drawVisible() {
  const box = $('pdfPages'), token = state.renderToken;
  const top = box.scrollTop - box.clientHeight, bottom = box.scrollTop + box.clientHeight * 2;
  let current = 1;
  for (const div of box.querySelectorAll('.page')) {
    const y = div.offsetTop, h = div.offsetHeight;
    if (y <= box.scrollTop + box.clientHeight / 2) current = +div.dataset.n;
    if (!div.dataset.drawn && y + h >= top && y <= bottom) { div.dataset.drawn = '1'; drawPage(div, token); }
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
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  div.appendChild(canvas);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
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
  const body = $('officeBody'); body.innerHTML = ''; $('sheetTabs').hidden = true;
  const buf = await file.arrayBuffer();
  const width = body.clientWidth;
  if (kind === 'docx') {
    await loadScript('vendor/office/jszip.min.js');
    await loadScript('vendor/office/docx-preview.min.js');
    const box = document.createElement('div'); body.appendChild(box);
    await window.docx.renderAsync(buf, box, null, { inWrapper: true, breakPages: true, experimental: true });
    const page = box.querySelector('section.docx');
    if (page && page.offsetWidth > width) box.style.zoom = String((width - 8) / (page.offsetWidth + 16));
  } else if (kind === 'xlsx') {
    await loadScript('vendor/office/xlsx.full.min.js');
    const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
    const tabs = $('sheetTabs'); tabs.innerHTML = '';
    const showSheet = (name) => {
      for (const b of tabs.children) b.classList.toggle('on', b.textContent === name);
      const html = window.XLSX.utils.sheet_to_html(wb.Sheets[name], { editable: false });
      body.innerHTML = html.replace(/<table/, '<table class="sheet"');
    };
    for (const name of wb.SheetNames) {
      const b = document.createElement('button'); b.textContent = name; b.onclick = () => showSheet(name); tabs.appendChild(b);
    }
    tabs.hidden = wb.SheetNames.length < 2;
    showSheet(wb.SheetNames[0]);
  } else if (kind === 'pptx') {
    await loadScript('vendor/office/pptx-preview.umd.js');
    const box = document.createElement('div'); box.className = 'pptx-box'; body.appendChild(box);
    const w = Math.min(width, 1000);
    const viewer = window.pptxPreview.init(box, { width: w, height: Math.round(w * 9 / 16), mode: 'list' });
    state.pptx = viewer;
    await viewer.preview(buf);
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
  await mod.default({ module_or_path: new URL('vendor/rhwp-core/rhwp_bg.wasm', location.href) });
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
    state.hdoc = new core.HwpDocument(new Uint8Array(await file.arrayBuffer()));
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
let hwpScrollTimer = 0;
$('hwpPages').addEventListener('scroll', () => { clearTimeout(hwpScrollTimer); hwpScrollTimer = setTimeout(drawHwpVisible, 60); }, { passive: true });

async function startEdit() {
  if (!state.file || state.editing) return;
  $('btnEdit').hidden = true; $('hwpPages').hidden = true; $('editor').hidden = false;
  state.editing = true;
  toast('편집기를 불러오는 중… (20~40초)', 120000);
  try {
    if (!state.editor) {
      state.editor = await createEditor('#editor', { width: '100%', height: '100%' });
      state.editor.onDocumentChanged?.(() => { state.dirty = true; });
    }
    const bytes = new Uint8Array(await state.file.arrayBuffer());
    await state.editor.loadFile(bytes, state.file.name, { skipUnsavedGuard: true });
    state.dirty = false;
    $('toast').hidden = true;
  } catch (e) {
    toast('편집기를 열지 못했어요(인터넷 확인): ' + (e?.message || e), 5000);
    state.editing = false; $('editor').hidden = true; $('hwpPages').hidden = false; $('btnEdit').hidden = false;
  }
}
$('btnEdit').addEventListener('click', startEdit);

// ── 지금 파일(고친 내용 포함) 꺼내기 ───────────────
async function currentFile() {
  const f = state.file;
  if (!f) return null;
  if ((state.kind === 'hwp' || state.kind === 'hwpx') && state.editor && state.editing && state.dirty) {
    const bytes = state.kind === 'hwpx' ? await state.editor.exportHwpx() : await state.editor.exportHwp();
    return new File([bytes], f.name, { type: state.kind === 'hwpx' ? 'application/hwp+zip' : 'application/x-hwp' });
  }
  return f;
}

// ── 공유(보내기) ──────────────────────────────────
async function shareCurrent() {
  try {
    const file = await currentFile();
    if (!file) return;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: file.name });
    } else {
      toast('이 브라우저는 파일 공유를 지원하지 않아요. 💾로 저장 후 보내 주세요.', 4000);
    }
  } catch (err) {
    if (err?.name !== 'AbortError') toast('공유하지 못했어요: ' + (err?.message || err), 4000);
  }
}
async function saveCurrent() {
  try {
    const file = await currentFile();
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    if (state.dirty) { state.file = file; saveRecent(file); state.editor?.notifySaved?.(file.name); state.dirty = false; }
    toast('다운로드 폴더에 저장했어요.');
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
    if (!res) { toast('공유된 파일을 찾지 못했어요.'); return; }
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
$('btnHome').onclick = () => {
  if (state.dirty && !confirm('고친 내용이 저장되지 않았어요. 그래도 나갈까요?')) return;
  state.dirty = false; show('home'); renderRecent();
};
$('btnShare').onclick = shareCurrent;
$('btnSave').onclick = saveCurrent;
$('zoomIn').onclick = () => zoom(1.25);
$('zoomOut').onclick = () => zoom(0.8);
window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

window.__docViewer = state; // 문제 확인용
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js').catch(() => {});
renderRecent();
takeSharedFile();
