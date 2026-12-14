// 내 문서 뷰어 — 더 쓰는 기능: 찾기·쪽 기억·쪽 이동·확대·밤 모드·읽어주기,
// 엑셀/워드 편집, PDF 표시·서명·쪽 편집·합치기, 사진→PDF
import { speech } from './native.js';
let A; // app.js가 넘겨주는 것들
const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initExtras(api) {
  A = api;
  $('btnMenu').onclick = openMenu;
  $('menu').addEventListener('click', (e) => { if (e.target.id === 'menu') closeMenu(); });
  $('findClose').onclick = closeFind;
  $('findNext').onclick = () => findStep(1);
  $('findPrev').onclick = () => findStep(-1);
  $('findInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(); } });
  $('scanInput').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) imagesToPdf(fs); };
  $('mergeInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pdfMerge(f); };
  $('bigScan').onclick = () => $('scanInput').click();
  if (localStorage.getItem('night') === '1') document.body.classList.add('night');
  for (const id of ['pdfPages', 'hwpPages', 'officeBody']) {
    $(id).addEventListener('scroll', () => { clearTimeout(savePos.t); savePos.t = setTimeout(savePos, 400); }, { passive: true });
    setupPinch($(id)); // 두 손가락 확대·축소
  }
}

// ── 메뉴(⋮) ─────────────────────────────────────
function menuItems() {
  const k = A.state.kind, inDoc = !!A.state.file;
  const hwpEditing = (k === 'hwp' || k === 'hwpx') && A.state.editing;
  const items = [];
  if (hwpEditing) items.push(['ℹ️ 고치는 중에는 편집기 위쪽 메뉴를 쓰세요', () => {}]);
  if (inDoc && !hwpEditing) {
    items.push(['🔍 문서 안 찾기', openFind], ['#️⃣ 쪽 이동', gotoPagePrompt]);
    items.push(['➕ 크게', () => zoomAll(1.25)], ['➖ 작게', () => zoomAll(0.8)]);
    items.push([document.body.classList.contains('night') ? '☀️ 밝은 화면' : '🌙 밤 모드', toggleNight]);
    items.push([speech.speaking ? '⏹ 읽기 멈춤' : '🔊 소리 내어 읽기', toggleSpeak]);
    if (k === 'xlsx' && !A.state.xlEditing) items.push(['✏️ 엑셀 고치기', startXlsxEdit]);
    if (k === 'docx' && !A.state.docEditing) {
      const on = $('officeBody').classList.contains('reflow');
      items.push([on ? '📄 쪽 모양으로 보기' : '📖 읽기 모드(글자 크게)', () => toggleReflow(!on)]);
      items.push(['✏️ 워드 글자 고치기', startDocxEdit]);
    }
    if (k === 'pdf') {
      items.push(['🖍 형광펜(이 쪽)', () => startDraw('hl')], ['✍️ 손글씨·서명(이 쪽)', () => startDraw('pen')], ['💬 글 넣기(이 쪽)', () => startDraw('text')]);
      items.push(['↻ 이 쪽 돌리기', () => pdfEdit('rotate')], ['🗑 이 쪽 빼기', () => pdfEdit('delete')], ['📎 다른 PDF 뒤에 붙이기', () => $('mergeInput').click()]);
    }
  }
  items.push(['📷 사진으로 PDF 만들기', () => $('scanInput').click()]);
  items.push(['ℹ️ 앱 정보·오픈소스 라이선스', openAbout]);
  return items;
}
// 워드 읽기 모드: 쪽 폭을 풀어 글자를 원래 크기로 폰 폭에 맞춰 보여 줌(다음에 열 때도 유지)
function toggleReflow(on) {
  $('officeBody').classList.toggle('reflow', on);
  localStorage.setItem('docReflow', on ? '1' : '0');
  A.state.fitDocx?.();
  A.toast(on ? '읽기 모드: 글자를 크게 보여 줘요(쪽 모양은 달라 보여요).' : '쪽 모양 그대로 보여 줘요.', 2500);
}
function openMenu() {
  const box = $('menuList'); box.innerHTML = ''; box.classList.remove('about');
  for (const [label, fn] of menuItems()) {
    const b = document.createElement('button'); b.textContent = label;
    b.onclick = () => { closeMenu(); fn(); };
    box.appendChild(b);
  }
  $('menu').hidden = false;
}
function closeMenu() { $('menu').hidden = true; $('menuList').classList.remove('about'); }

// ── 앱 정보·오픈소스 라이선스 고지 ─────────────────
async function openAbout() {
  const box = $('menuList'); box.innerHTML = ''; box.classList.add('about');
  const ver = $('ver')?.textContent || '';
  box.insertAdjacentHTML('beforeend', `<div class="aboutHead"><b>내 문서 뷰어</b> <span>${esc(ver)}</span><button id="aboutClose">✕</button></div>
    <p>광고·로그인 없음. 파일은 휴대폰 안에서만 열고 고칩니다(서버로 보내지 않음).<br>
    단, 한글 <b>✏️ 고치기</b>는 rhwp 편집기 웹페이지(edwardkim.github.io/rhwp)를 불러와 그 안에서 고칩니다.</p>
    <p>이 앱은 아래 오픈소스 부품으로 만들었습니다. 각 부품의 저작권과 라이선스 원문입니다.</p><pre id="noticeText">불러오는 중…</pre>`);
  $('aboutClose').onclick = closeMenu;
  $('menu').hidden = false;
  try { $('noticeText').textContent = await (await fetch('vendor/THIRD-PARTY-NOTICES.txt')).text(); }
  catch { $('noticeText').textContent = '라이선스 파일을 불러오지 못했어요.'; }
}

// ── 보이는 쪽 목록·지금 쪽 ────────────────────────
function scroller() {
  const k = A.state.kind;
  if (k === 'pdf') return $('pdfPages');
  if (k === 'hwp' || k === 'hwpx') return $('hwpPages');
  return $('officeBody');
}
function pageEls() {
  const k = A.state.kind;
  if (k === 'pdf') return [...$('pdfPages').querySelectorAll('.page')];
  if (k === 'hwp' || k === 'hwpx') return [...$('hwpPages').querySelectorAll('.hpage')];
  if (k === 'docx') return [...$('officeBody').querySelectorAll('section.docx')];
  if (k === 'pptx') return [...$('officeBody').querySelectorAll('[class*="pptx-preview-slide-wrapper-"]')];
  return [];
}
function currentPageIndex() {
  const box = scroller(), els = pageEls();
  const mid = box.getBoundingClientRect().top + box.clientHeight / 3;
  let cur = 0;
  els.forEach((el, i) => { if (el.getBoundingClientRect().top <= mid) cur = i; });
  return cur;
}
function scrollToPage(i) {
  const els = pageEls(); if (!els.length) return;
  i = Math.max(0, Math.min(els.length - 1, i));
  const box = scroller();
  box.scrollTop += els[i].getBoundingClientRect().top - box.getBoundingClientRect().top - 4;
  A.redraw();
}
function gotoPagePrompt() {
  const n = pageEls().length;
  if (!n) { A.toast('이 문서는 쪽 구분이 없어요.'); return; }
  const v = prompt(`몇 쪽으로 갈까요? (1~${n})`, String(currentPageIndex() + 1));
  if (v && +v) scrollToPage(+v - 1);
}

// ── 마지막 위치 기억 ─────────────────────────────
const posKey = () => A.state.file && `pos:${A.state.file.name}:${A.state.file.size}`;
function savePos() {
  const k = posKey(); if (!k) return;
  const box = scroller(); if (!box || box.hidden) return;
  localStorage.setItem(k, JSON.stringify({ r: box.scrollTop / Math.max(1, box.scrollHeight), at: Date.now() }));
}
export async function restorePos() {
  const k = posKey(); if (!k) return;
  let p; try { p = JSON.parse(localStorage.getItem(k)); } catch {}
  if (!p || !(p.r > 0.01)) return;
  await new Promise((r) => setTimeout(r, 300));
  const box = scroller(); box.scrollTop = p.r * box.scrollHeight; A.redraw();
  A.toast('지난번 보던 곳부터 보여 드려요.');
}

// ── 확대·밤 모드 ────────────────────────────────
function setupPinch(box) {
  let d0 = 0, f = 1, ox = 0, oy = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || $('drawBar') && !$('drawBar').hidden) return;
    d0 = dist(e.touches); f = 1;
    const r = box.getBoundingClientRect();
    ox = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left; oy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    box.style.transformOrigin = `${ox}px ${oy}px`;
  }, { passive: true });
  box.addEventListener('touchmove', (e) => {
    if (!d0 || e.touches.length !== 2) return;
    e.preventDefault();
    f = Math.min(3, Math.max(0.4, dist(e.touches) / d0));
    box.style.transform = `scale(${f})`;
  }, { passive: false });
  const end = (e) => {
    if (!d0 || e.touches.length >= 2) return;
    d0 = 0; box.style.transform = ''; box.style.transformOrigin = '';
    if (Math.abs(f - 1) > 0.06) zoomAll(f, true);
  };
  box.addEventListener('touchend', end); box.addEventListener('touchcancel', end);
}
function zoomAll(f, quiet) {
  const k = A.state.kind;
  if (k === 'pdf') { A.zoomPdf(f); return; }
  const box = scroller(), ratio = box.scrollTop / Math.max(1, box.scrollHeight);
  if (k === 'hwp' || k === 'hwpx') {
    A.state.hscale = Math.min(4, Math.max(0.5, (A.state.hscale || 1) * f));
    box.style.setProperty('--hs', A.state.hscale);
  } else {
    const inner = box.firstElementChild; if (!inner) return;
    const z = Math.min(4, Math.max(0.3, (parseFloat(inner.style.zoom) || 1) * f));
    inner.style.zoom = String(z);
  }
  box.scrollTop = ratio * box.scrollHeight; A.redraw();
  if (!quiet) A.toast(`${f > 1 ? '크게' : '작게'} 했어요.`, 1000);
}
function toggleNight() {
  const on = document.body.classList.toggle('night');
  localStorage.setItem('night', on ? '1' : '0');
}

// ── 쪽(문단) 글자 꺼내기 ─────────────────────────
async function pageTexts() {
  const k = A.state.kind;
  if (k === 'pdf') {
    const pdf = A.state.pdf, out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      out.push(tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join(''));
    }
    return out;
  }
  if (k === 'hwp' || k === 'hwpx') {
    const out = [], d = document.createElement('div');
    for (let i = 0; i < A.state.hdoc.pageCount(); i++) {
      d.innerHTML = A.state.hdoc.renderPageSvg(i);
      out.push([...d.querySelectorAll('text')].map((t) => t.textContent).join(''));
    }
    return out;
  }
  const els = pageEls();
  return els.length ? els.map((e) => e.innerText) : [$('officeBody').innerText];
}

// ── 찾기 ────────────────────────────────────────
const F = { q: '', hits: [], i: -1, texts: null };
function openFind() { $('findBar').hidden = false; $('findInput').focus(); $('findInput').select(); }
function closeFind() { $('findBar').hidden = true; clearMarks(); F.hits = []; $('findCount').textContent = ''; }
function clearMarks() {
  for (const m of document.querySelectorAll('mark.fm')) m.replaceWith(document.createTextNode(m.textContent));
  for (const m of document.querySelectorAll('.fmspan, .fmchar, td.fmcell')) m.classList.remove('fmspan', 'fmchar', 'fmcell', 'on');
  $('officeBody').normalize();
}
// PDF(글자 층)·한글(글자마다 따로)에서 찾은 글자를 그 쪽 안에 표시
async function markOnPage(i, q) {
  for (const m of document.querySelectorAll('.fmspan, .fmchar')) m.classList.remove('fmspan', 'fmchar');
  const pdf = A.state.kind === 'pdf', qn = q.replace(/\s+/g, '').toLowerCase();
  for (let t = 0; t < 30; t++) {
    const items = pageEls()[i]?.querySelectorAll(pdf ? '.textLayer span' : 'svg text');
    if (items?.length) {
      let str = '', map = [], first = null;
      items.forEach((el, idx) => { for (const ch of el.textContent) { if (/\s/.test(ch)) continue; str += ch.toLowerCase(); map.push(idx); } });
      for (let at = str.indexOf(qn); at >= 0; at = str.indexOf(qn, at + qn.length)) {
        for (let j = at; j < at + qn.length; j++) { const el = items[map[j]]; el.classList.add(pdf ? 'fmspan' : 'fmchar'); first ??= el; }
      }
      first?.scrollIntoView({ block: 'center' });
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
async function runFind() {
  const q = $('findInput').value.trim(); if (!q) return;
  clearMarks(); F.q = q; F.hits = []; F.i = -1;
  const k = A.state.kind;
  if (k === 'xlsx' && A.state.xlWorkbook) {
    // 엑셀은 모든 시트에서 찾는다(보이는 시트만이 아니라)
    const wb = A.state.xlWorkbook, ql = q.toLowerCase();
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      for (const addr of Object.keys(ws)) {
        if (addr[0] === '!') continue;
        const c = ws[addr], t = String(c.w ?? c.v ?? '');
        if (t.toLowerCase().includes(ql)) F.hits.push({ sheet: name, addr });
      }
    }
    const order = (a) => { const m = /^([A-Z]+)(\d+)$/.exec(a.addr); return wb.SheetNames.indexOf(a.sheet) * 1e9 + (m ? +m[2] * 1e3 + m[1].length * 100 + m[1].charCodeAt(0) : 0); };
    F.hits.sort((a, b) => order(a) - order(b));
  } else if (k === 'docx' || k === 'pptx' || k === 'xlsx') {
    // 화면 글자에 직접 표시
    const walker = document.createTreeWalker($('officeBody'), NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    const ql = q.toLowerCase();
    for (const n of nodes) {
      const t = n.nodeValue, tl = t.toLowerCase(); let at = tl.indexOf(ql); if (at < 0) continue;
      const frag = document.createDocumentFragment(); let last = 0;
      while (at >= 0) {
        frag.append(t.slice(last, at));
        const m = document.createElement('mark'); m.className = 'fm'; m.textContent = t.slice(at, at + q.length);
        frag.append(m); F.hits.push(m); last = at + q.length; at = tl.indexOf(ql, last);
      }
      frag.append(t.slice(last)); n.replaceWith(frag);
    }
  } else {
    A.toast('찾는 중…', 20000);
    const texts = await pageTexts(); $('toast').hidden = true;
    const qn = q.replace(/\s+/g, '').toLowerCase();
    texts.forEach((t, i) => {
      const tn = t.replace(/\s+/g, '').toLowerCase(); let at = tn.indexOf(qn);
      while (at >= 0) { F.hits.push(i); at = tn.indexOf(qn, at + qn.length); }
    });
  }
  if (!F.hits.length) { $('findCount').textContent = '0건'; A.toast('찾는 글자가 없어요.'); return; }
  findStep(1);
}
function findStep(d) {
  if (!F.hits.length) { runFind(); return; }
  F.i = (F.i + d + F.hits.length) % F.hits.length;
  $('findCount').textContent = `${F.i + 1}/${F.hits.length}`;
  const h = F.hits[F.i];
  if (h && h.sheet) {
    if (A.state.xlSheet !== h.sheet) A.state.showSheet?.(h.sheet);
    for (const m of document.querySelectorAll('td.fmcell')) m.classList.remove('fmcell', 'on');
    const td = $('officeBody').querySelector(`td[id$="-${h.addr}"]`);
    if (td) { td.classList.add('fmcell', 'on'); td.scrollIntoView({ block: 'center', inline: 'center' }); }
    else A.toast(`「${h.sheet}」 시트 ${h.addr} 칸(화면에 안 보이는 범위)`, 2500);
    return;
  }
  if (typeof h === 'number') { scrollToPage(h); A.toast(`${h + 1}쪽에 있어요.`, 1500); markOnPage(h, F.q); }
  else { for (const m of F.hits) m.classList.remove('on'); h.classList.add('on'); h.scrollIntoView({ block: 'center' }); }
}

// ── 소리 내어 읽기 ───────────────────────────────
async function toggleSpeak() {
  if (speech.speaking) { speech.stop(); return; }
  const texts = await pageTexts();
  const start = A.state.kind === 'xlsx' ? 0 : currentPageIndex();
  const all = texts.slice(start).join('\n').replace(/[ \t]+/g, ' ').trim();
  if (!all) { A.toast('읽을 글자가 없어요(그림으로 된 문서일 수 있어요).'); return; }
  const parts = all.match(/[^.!?。\n]{1,180}[.!?。\n]?/g) || [all];
  try { await speech.speak(parts); } catch (e) { A.toast(e?.message || String(e), 4000); return; }
  A.toast('읽기 시작(⋮ 메뉴에서 멈춤)', 2000);
}

// ── 엑셀 고치기: 값만 바꿔 원래 서식 유지(ExcelJS) ───
async function startXlsxEdit() {
  const st = A.state;
  st.xlEditing = true; st.xlEdits = st.xlEdits || new Map();
  st.makeSheetEditable = (sheetName) => {
    const ws = st.xlWorkbook?.Sheets?.[sheetName] || {};
    for (const td of $('officeBody').querySelectorAll('td[id]')) {
      // 수식 칸은 고치지 않는다(고치면 다른 칸 계산이 깨질 수 있음) → 회색
      if (ws[td.id.replace(/^.*-/, '')]?.f) { td.classList.add('fx'); td.title = '수식 칸은 엑셀(PC)에서 고쳐 주세요'; continue; }
      td.contentEditable = 'true';
      td.oninput = () => {
        const addr = td.id.replace(/^.*-/, '');
        st.xlEdits.set(sheetName + '!' + addr, { sheet: sheetName, addr, text: td.innerText.trim() });
        st.dirty = true;
      };
    }
  };
  st.makeSheetEditable(st.xlSheet);
  $('officeBody').classList.add('editing');
  A.toast('칸을 눌러 고치세요. 회색 칸은 수식이라 못 고쳐요. 다 고치면 💾·📤.', 5000);
  st.exportEdited = exportXlsx;
}
function cellValue(text) {
  if (text.startsWith('=')) return { formula: text.slice(1) };
  const n = text.replace(/,/g, '');
  if (/^-?\d+(\.\d+)?$/.test(n)) return Number(n);
  return text;
}
// 엑셀 파일 속 표(XML)에서 고친 칸만 바꿔 쓰기 → 차트·그림·메모·인쇄 설정·서식이 그대로 남는다
async function patchXlsx(buf, edits) {
  await A.loadScript('vendor/office/jszip.min.js');
  const zip = await window.JSZip.loadAsync(buf);
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const XMLNS = 'http://www.w3.org/XML/1998/namespace';
  const parse = async (path) => new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml');
  const wb = await parse('xl/workbook.xml'), rels = await parse('xl/_rels/workbook.xml.rels');
  const target = {};
  for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
  const pathOf = {};
  for (const sh of wb.getElementsByTagNameNS(M, 'sheet')) {
    const t = target[sh.getAttributeNS(R, 'id') || sh.getAttribute('r:id')]; if (!t) continue;
    pathOf[sh.getAttribute('name')] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
  }
  const colNum = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const bySheet = new Map();
  for (const e of edits) { if (!bySheet.has(e.sheet)) bySheet.set(e.sheet, []); bySheet.get(e.sheet).push(e); }
  for (const [name, list] of bySheet) {
    const path = pathOf[name]; if (!path || !zip.file(path)) throw new Error('시트를 찾지 못했어요: ' + name);
    const doc = await parse(path), data = doc.getElementsByTagNameNS(M, 'sheetData')[0];
    for (const e of list) {
      const m = /^([A-Z]+)(\d+)$/.exec(e.addr); if (!m) continue;
      const rn = +m[2], cn = colNum(m[1]);
      let row = [...data.children].find((r) => +r.getAttribute('r') === rn);
      if (!row) {
        row = doc.createElementNS(M, 'row'); row.setAttribute('r', String(rn));
        data.insertBefore(row, [...data.children].find((r) => +r.getAttribute('r') > rn) || null);
      }
      let c = [...row.children].find((x) => x.getAttribute('r') === e.addr);
      if (!c) {
        c = doc.createElementNS(M, 'c'); c.setAttribute('r', e.addr);
        row.insertBefore(c, [...row.children].find((x) => colNum(/^[A-Z]+/.exec(x.getAttribute('r') || 'A')[0]) > cn) || null);
      }
      if (c.getElementsByTagNameNS(M, 'f').length) continue;          // 수식 칸은 건드리지 않음
      while (c.firstChild) c.removeChild(c.firstChild);
      c.removeAttribute('t');
      const v = cellValue(e.text);
      if (e.text === '') continue;
      if (typeof v === 'number') { const el = doc.createElementNS(M, 'v'); el.textContent = String(v); c.appendChild(el); }
      else if (typeof v === 'object') { const el = doc.createElementNS(M, 'f'); el.textContent = v.formula; c.appendChild(el); }
      else {
        c.setAttribute('t', 'inlineStr');
        const is = doc.createElementNS(M, 'is'), t = doc.createElementNS(M, 't');
        t.setAttributeNS(XMLNS, 'xml:space', 'preserve'); t.textContent = v; is.appendChild(t); c.appendChild(is);
      }
    }
    zip.file(path, new XMLSerializer().serializeToString(doc));
  }
  // 엑셀이 열 때 다시 계산하게(합계 칸 등이 고친 값으로 바뀜)
  let calc = wb.getElementsByTagNameNS(M, 'calcPr')[0];
  if (!calc) {
    calc = wb.createElementNS(M, 'calcPr');
    const after = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'];
    wb.documentElement.insertBefore(calc, [...wb.documentElement.children].find((x) => after.includes(x.localName)) || null);
  }
  calc.setAttribute('fullCalcOnLoad', '1');
  zip.file('xl/workbook.xml', new XMLSerializer().serializeToString(wb));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

async function exportXlsx() {
  const st = A.state, isXlsx = /\.xlsx$/i.test(st.file.name);
  if (isXlsx) {
    try {
      const out = await patchXlsx(await st.file.arrayBuffer(), [...st.xlEdits.values()]);
      return new File([out], st.file.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    } catch (e) { console.warn('직접 고치기 실패 → ExcelJS로', e); }
    try {
      await A.loadScript('vendor/office/exceljs.min.js');
      const wb = new window.ExcelJS.Workbook();
      await wb.xlsx.load(await st.file.arrayBuffer());
      for (const e of st.xlEdits.values()) {
        const ws = wb.getWorksheet(e.sheet); if (!ws) continue;
        ws.getCell(e.addr).value = cellValue(e.text);
      }
      return new File([await wb.xlsx.writeBuffer()], st.file.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    } catch (e) { console.warn('ExcelJS로 못 읽어 SheetJS로 저장', e); }
  }
  // xls·csv: SheetJS로 xlsx 새로 쓰기(서식은 일부 빠짐)
  const wb = st.xlWorkbook, X = window.XLSX;
  for (const n of wb.SheetNames) {
    const ws = wb.Sheets[n]; if (ws['!fullref']) ws['!ref'] = ws['!fullref'];
    // 옛 파일 속 깨진 수식(지워진 시트·다른 파일을 가리키는 #REF!L8, [1]Sheet!A1 등)은 엑셀이 파일째 못 열게 만든다 → 계산된 값만 남김
    for (const k in ws) { const c = ws[k]; if (k[0] !== '!' && c?.f && /#REF!|\[\d+\]|#NAME\?/i.test(c.f)) delete c.f; }
  }
  for (const e of st.xlEdits.values()) {
    const v = cellValue(e.text);
    X.utils.sheet_add_aoa(wb.Sheets[e.sheet], [[typeof v === 'object' ? { t: 'n', f: v.formula } : v]], { origin: e.addr });
  }
  const name = st.file.name.replace(/\.(xlsx|xls|csv)$/i, '') + '.xlsx';
  A.toast('옛 형식이라 xlsx로 저장해요(서식 일부가 빠질 수 있어요).', 4000);
  return new File([X.write(wb, { type: 'array', bookType: 'xlsx' })], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ── 워드 글자 고치기: 문단 글자만 바꾸고 서식(첫 글자 모양) 유지 ───
async function startDocxEdit() {
  const st = A.state;
  await A.loadScript('vendor/office/jszip.min.js');
  const zip = await window.JSZip.loadAsync(await st.file.arrayBuffer());
  const xml = await zip.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const paras = [...doc.getElementsByTagNameNS(W, 'p')];
  st.docEditing = true; st.docx = { zip, doc, paras, edits: new Map() };
  const body = $('officeBody'); body.innerHTML = '';
  const wrap = document.createElement('div'); wrap.className = 'docedit'; body.appendChild(wrap);
  wrap.insertAdjacentHTML('beforeend', '<p class="note">글자만 고칠 수 있어요(표·그림·글자 모양은 그대로). 고친 글자는 바로 앞 글자 모양을 따라가요. 다 고치면 💾·📤.</p>');
  paras.forEach((p, i) => {
    const text = [...p.getElementsByTagNameNS(W, 't')].map((t) => t.textContent).join('');
    if (!text && !p.getElementsByTagNameNS(W, 'r').length) return;
    const inTable = !!p.closest?.('tbl') || (() => { let n = p.parentNode; while (n) { if (n.localName === 'tbl') return true; n = n.parentNode; } return false; })();
    const div = document.createElement('div'); div.className = 'para' + (inTable ? ' intable' : '');
    div.contentEditable = 'true'; div.textContent = text;
    div.oninput = () => { st.docx.edits.set(i, div.innerText.replace(/\n/g, ' ')); st.dirty = true; };
    wrap.appendChild(div);
  });
  st.exportEdited = exportDocx;
  A.toast('문단을 눌러 고치세요.', 3000);
}
async function exportDocx() {
  const st = A.state, { zip, doc, paras, edits } = st.docx;
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  for (const [i, text] of edits) {
    const p = paras[i], ts = [...p.getElementsByTagNameNS(W, 't')];
    if (ts.length) {
      // 바뀐 가운데 부분만 바꾼다(앞뒤 그대로인 글자는 원래 굵게·색 등 모양 유지)
      const old = ts.map((t) => t.textContent).join('');
      let a = 0; while (a < old.length && a < text.length && old[a] === text[a]) a++;
      let q = 0; while (q < old.length - a && q < text.length - a && old[old.length - 1 - q] === text[text.length - 1 - q]) q++;
      const b = old.length - q, mid = text.slice(a, text.length - q);
      // 넣을 글은 바로 앞 글자의 모양을 따른다(맨 앞이면 첫 덩어리)
      let pos = 0, host = ts[0];
      for (const t of ts) { const s0 = pos, s1 = pos + t.textContent.length; pos = s1; if (a > s0 && a <= s1) { host = t; break; } }
      pos = 0;
      for (const t of ts) {
        const tx = t.textContent, s0 = pos; pos += tx.length;
        const keepL = tx.slice(0, Math.max(0, Math.min(tx.length, a - s0)));
        const keepR = tx.slice(Math.max(0, Math.min(tx.length, b - s0)));
        const nt = keepL + (t === host ? mid : '') + keepR;
        if (nt !== tx) { t.textContent = nt; t.setAttribute('xml:space', 'preserve'); }
      }
    } else {
      const r = doc.createElementNS(W, 'w:r'), t = doc.createElementNS(W, 'w:t');
      t.setAttribute('xml:space', 'preserve'); t.textContent = text; r.appendChild(t); p.appendChild(r);
    }
  }
  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return new File([out], st.file.name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ── PDF: 쪽 돌리기·빼기·합치기·표시(pdf-lib) ─────────
async function pdfLib() { await A.loadScript('vendor/office/pdf-lib.min.js'); return window.PDFLib; }
async function loadForEdit() {
  const L = await pdfLib();
  return [L, await loadPdfDoc(L, await A.state.file.arrayBuffer(), A.state.pdfPw)];
}
// 공문서에 흔한 「편집 제한」 PDF(여는 암호 없음)·암호 PDF는 qpdf로 먼저 풀고 고친다(저장본은 제한·암호 없이 저장됨)
async function loadPdfDoc(L, buf, pw) {
  try { return await L.PDFDocument.load(buf); }
  catch (e) {
    if (!/encrypt/i.test(String(e?.message || e))) throw e;
    A.toast('편집 제한을 푸는 중…', 30000);
    let out = null;
    try { out = await qpdfDecrypt(buf, pw); } catch (err) { console.warn('qpdf', err); }
    $('toast').hidden = true;
    if (!out?.length) throw new Error('암호가 걸린 PDF라 고칠 수 없어요(보기만 돼요).');
    return await L.PDFDocument.load(out);
  }
}
let qpdfCreate = null;
async function qpdfDecrypt(buf, pw) {
  if (!qpdfCreate) { await A.loadScript('vendor/qpdf/qpdf.js'); qpdfCreate = window.Module; }
  const q = await qpdfCreate({ locateFile: () => new URL('./vendor/qpdf/qpdf.wasm', import.meta.url).href, noInitialRun: true, print() {}, printErr() {} });
  q.FS.writeFile('/in.pdf', new Uint8Array(buf));
  try { q.callMain(['--decrypt', ...(pw ? ['--password=' + pw] : []), '/in.pdf', '/out.pdf']); } catch {} // 끝 코드 3(경고)도 결과는 나옴
  try { return q.FS.readFile('/out.pdf'); } catch { return null; }
}
async function replacePdf(bytes, msg, keepPage) {
  const f = new File([bytes], A.state.file.name, { type: 'application/pdf' });
  A.state.file = f; A.state.dirty = true;
  await A.reopenPdf(f);
  if (keepPage != null) scrollToPage(keepPage);
  A.toast(msg + ' 💾·📤로 저장하세요.', 3000);
}
async function pdfEdit(op) {
  try {
    const i = currentPageIndex();
    const [L, doc] = await loadForEdit();
    if (op === 'rotate') { const p = doc.getPage(i); p.setRotation(L.degrees((p.getRotation().angle + 90) % 360)); }
    if (op === 'delete') {
      if (doc.getPageCount() < 2) { A.toast('한 쪽뿐이라 뺄 수 없어요.'); return; }
      if (!confirm(`${i + 1}쪽을 뺄까요?`)) return;
      doc.removePage(i);
    }
    await replacePdf(await doc.save(), op === 'rotate' ? `${i + 1}쪽을 돌렸어요.` : `${i + 1}쪽을 뺐어요.`, Math.min(i, doc.getPageCount() - 1));
  } catch (e) { A.toast(e.message, 4000); }
}
async function pdfMerge(other) {
  try {
    const [L, doc] = await loadForEdit();
    const src = await loadPdfDoc(L, await other.arrayBuffer());
    for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
    await replacePdf(await doc.save(), `${other.name}을(를) 뒤에 붙였어요.`);
  } catch (e) { A.toast('붙이지 못했어요: ' + e.message, 4000); }
}

// 이 쪽 위에 그리기 → 확인하면 투명 그림으로 쪽에 얹기
const HL_COLOR = '#ffd400', HL_OPACITY = 0.55; // 형광펜 색·진하기(화면과 저장 PDF가 같게)
function startDraw(mode) {
  const i = currentPageIndex(), pageDiv = pageEls()[i]; if (!pageDiv) return;
  const hl = mode === 'hl';
  const cv = document.createElement('canvas'); cv.className = 'drawlayer' + (hl ? ' hl' : '');
  const r = pageDiv.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 3);
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  pageDiv.appendChild(cv);
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 형광펜은 불투명 노랑으로 그리고, 반투명·곱하기는 캔버스 전체에 한 번만 → 겹쳐 칠해도 진해지지 않고 글자가 보임
  if (hl) { ctx.strokeStyle = HL_COLOR; ctx.lineWidth = Math.max(10, r.width / 45); }
  else { ctx.strokeStyle = mode === 'pen' ? '#1d3fbf' : '#d00'; ctx.lineWidth = 2.5; }
  const pt = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  let drawing = false, last = null, touched = false;
  cv.onpointerdown = (e) => {
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    if (mode === 'text') {
      const [x, y] = pt(e); const t = prompt('넣을 글'); if (!t) return;
      touched = true;
      ctx.fillStyle = '#d00'; ctx.font = `${Math.max(12, r.width / 40)}px sans-serif`;
      t.split('\n').forEach((line, k) => ctx.fillText(line, x, y + k * r.width / 34));
      return;
    }
    drawing = true; touched = true; last = pt(e);
    if (hl) { ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(last[0] + 0.1, last[1]); ctx.stroke(); }
  };
  cv.onpointermove = (e) => {
    if (!drawing) return; const p = pt(e);
    ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke(); last = p;
  };
  cv.onpointerup = () => { drawing = false; };
  const bar = $('drawBar'); bar.hidden = false;
  $('drawHint').textContent = mode === 'text' ? '글 넣을 곳을 누르세요' : mode === 'hl' ? '칠할 곳을 문지르세요' : '손가락으로 쓰세요';
  $('pdfPages').style.overflow = 'hidden';
  const end = () => { bar.hidden = true; cv.remove(); $('pdfPages').style.overflow = ''; A.state.drawPending = null; };
  $('drawCancel').onclick = end;
  // 「넣기」를 안 누르고 💾·📤·뒤로를 눌러도 칠한 것이 빠지지 않게 먼저 넣는다
  A.state.drawPending = { touched: () => touched, apply: () => $('drawOk').onclick(), cancel: end };
  $('drawOk').onclick = async () => {
    try {
      if (!touched) { end(); return; }
      const png = await new Promise((res) => cv.toBlob(res, 'image/png'));
      end();
      const [L, doc] = await loadForEdit();
      const page = doc.getPage(i), img = await doc.embedPng(await png.arrayBuffer());
      const { width, height } = page.getSize(), rot = page.getRotation().angle % 360;
      const [w, h] = rot === 90 || rot === 270 ? [height, width] : [width, height];
      // 돌린 쪽이면 그림도 같이 돌려 얹기
      const opts = rot === 90 ? { x: width, y: 0, width: w, height: h, rotate: L.degrees(90) }
        : rot === 180 ? { x: width, y: height, width: w, height: h, rotate: L.degrees(180) }
        : rot === 270 ? { x: 0, y: height, width: w, height: h, rotate: L.degrees(270) }
        : { x: 0, y: 0, width, height };
      // 형광펜은 곱하기 섞기+반투명으로 얹어 밑의 글자가 그대로 보이게
      page.drawImage(img, hl ? { ...opts, opacity: HL_OPACITY, blendMode: L.BlendMode.Multiply } : opts);
      await replacePdf(await doc.save(), `${i + 1}쪽에 넣었어요.`, i);
    } catch (e) { A.toast(e.message, 4000); throw e; }
  };
}

// ── 사진 여러 장 → PDF ───────────────────────────
export async function imagesToPdf(files) {
  try {
    A.toast(`사진 ${files.length}장으로 PDF 만드는 중…`, 60000);
    const L = await pdfLib(), doc = await L.PDFDocument.create();
    for (const f of files) {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const jpg = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      const img = await doc.embedJpg(await jpg.arrayBuffer());
      // A4 폭(595pt)에 맞춤
      const w = 595, h = (w * c.height) / c.width;
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    }
    const d = new Date(), name = `스캔_${d.getMonth() + 1}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.pdf`;
    $('toast').hidden = true;
    await A.openFile(new File([await doc.save()], name, { type: 'application/pdf' }));
    A.state.dirty = true;
    A.toast('PDF를 만들었어요. 💾·📤로 저장·공유하세요.', 4000);
  } catch (e) { A.toast('PDF를 만들지 못했어요: ' + e.message, 5000); }
}
