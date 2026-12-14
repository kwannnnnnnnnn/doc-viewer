// 안드로이드 에뮬레이터에서 실제 앱(디버그판)으로 형식마다 열기 → 고치기 → 💾 저장 → 📤 공유를 해 보고
// 화면 캡처·저장된 파일·기록을 device-out/에 남긴다. (GitHub Actions device-test.yml이 실행)
// 손가락 동작은 adb input(실제 터치 신호)으로, 글자 입력은 adb input text(영문)와 시험 키보드(device-test/ime, 한글 조합)로 한다.
import { _android as android } from 'playwright';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = 'device-out', PKG = 'kr.mydoc.viewer', FILES = 'device-test/files';
fs.mkdirSync(`${OUT}/saved`, { recursive: true });
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); fs.appendFileSync(`${OUT}/log.txt`, s + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const result = (file, step, ok, note = '') => { results.push({ file, step, ok, note }); log(`${ok ? 'OK ' : 'NG '} [${file}] ${step} ${note}`); };

const [dev] = await android.devices();
// 한글이 든 명령은 adb 프로그램으로(플레이라이트 셸은 한글 길이를 잘못 세어 명령 끝이 잘린다)
const sh = async (c) => (/[^\x00-\x7f]/.test(c) ? execFileSync('adb', ['shell', c], { encoding: 'utf8' }) : (await dev.shell(c)).toString());
let shotN = 0;
const shot = async (name) => { const f = `${OUT}/${String(++shotN).padStart(2, '0')}_${name}.png`; await dev.screenshot({ path: f }); return f; };

// ── 앱 켜고 웹 화면 잡기 ──
await sh(`am force-stop ${PKG}`);
await sh(`am start -n ${PKG}/.MainActivity`);
const wv = await dev.webView({ pkg: PKG }, { timeout: 60000 });
const page = await wv.page();
await page.waitForFunction(() => !!window.__docViewer, null, { timeout: 60000 });
let lastDialog = null;
// 묻는 창(confirm)은 앱(Capacitor)이 휴대폰 창으로 띄운다 → 여기서 답하지 않고(답하면 휴대폰 창이 화면에 남음) 사람처럼 단추를 누른다
page.on('dialog', (d) => { lastDialog = d.message(); log('  [묻는 창]', d.message().replace(/\n/g, ' ')); });
page.on('console', (m) => { if (/error|warn/.test(m.type())) log('  [콘솔]', m.type(), m.text().slice(0, 300)); });
page.on('pageerror', (e) => log('  [오류]', String(e).slice(0, 300)));
const view = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent, ver: document.body.innerText.match(/판 v\d+[^\n]*/)?.[0] }));
// 웹 화면이 휴대폰 화면 어디에 있는지(위 상태 표시줄 등)
let off = { x: 0, y: 0 };
try {
  await sh('uiautomator dump /sdcard/ui.xml');
  const xml = await sh('cat /sdcard/ui.xml');
  const m = xml.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (m) off = { x: +m[1], y: +m[2] };
} catch {}
log('키보드', (await sh('settings get secure default_input_method')).trim());
log('화면', view, '웹 화면 위치', off, (await sh('wm size')).trim(), (await sh('wm density')).trim());
await shot('첫화면');

// CSS 좌표 → 휴대폰 화면 좌표
const P = (x, y) => [Math.round(off.x + x * view.dpr), Math.round(off.y + y * view.dpr)];
async function rectOf(sel, frame = page) {
  return frame.evaluate((s) => { const e = typeof s === 'string' ? document.querySelector(s) : null; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);
}
async function frameOffset(frame) {
  const el = await frame.frameElement(); const b = await el.boundingBox(); return { x: b.x, y: b.y };
}
async function tapCss(x, y) { const [a, b] = P(x, y); await sh(`input tap ${a} ${b}`); }
async function tapSel(sel) { const r = await rectOf(sel); if (!r) throw new Error('없는 단추 ' + sel); await tapCss(r.x + r.w / 2, r.y + r.h / 2); }
// 휴대폰 묻는 창 단추 누르기(ok=true → 확인, false → 취소). 창이 없으면 false
async function answerDialog(ok, wait = 2500) {
  const t0 = Date.now();
  while (Date.now() - t0 < wait) {
    try {
      await sh('uiautomator dump /sdcard/ui.xml'); const xml = await sh('cat /sdcard/ui.xml');
      const m = xml.match(new RegExp(`resource-id="android:id/button${ok ? 1 : 2}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
      if (m) { await sh(`input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); await sleep(700); return true; }
    } catch {}
    await sleep(300);
  }
  return false;
}
async function toasts() { return page.evaluate(() => (window.__t || []).slice()); }
await page.evaluate(() => {
  window.__t = []; const t = document.getElementById('toast');
  new MutationObserver(() => { if (!t.hidden && t.textContent) window.__t.push(t.textContent); }).observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
});
async function waitToast(re, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const t = await toasts(); const hit = t.find((x) => re.test(x)); if (hit) return hit; await sleep(300); }
  return null;
}
// 한글 입력: 시험 키보드에 삼성·지보드와 같은 순서(조합 중 글자 바꾸기 → 확정)를 보낸다
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const syl = (c, v, j = 0) => String.fromCharCode(0xac00 + c * 588 + v * 28 + j);
function imeSteps(word) {
  const S = [...word].map((ch) => { const n = ch.charCodeAt(0) - 0xac00; return { c: Math.floor(n / 588), v: Math.floor((n % 588) / 28), j: n % 28 }; });
  const out = []; let moved = false;
  S.forEach((x, i) => {
    if (!moved) out.push('C:' + CHO[x.c]);
    out.push('C:' + syl(x.c, x.v)); if (x.j) out.push('C:' + syl(x.c, x.v, x.j));
    const n = S[i + 1]; moved = false;
    if (!n) { out.push('M:' + syl(x.c, x.v, x.j)); return; }
    const asJong = JONG.indexOf(CHO[n.c]);
    if (!x.j && asJong > 0) { out.push('C:' + syl(x.c, x.v, asJong), 'M:' + syl(x.c, x.v)); moved = true; } // 받침으로 붙었다가 다음 모음에 넘어감(시+ㅎ → 싷 → 시/허)
    else out.push('M:' + syl(x.c, x.v, x.j));
  });
  return out;
}
async function typeKorean(word) {
  const steps = imeSteps(word);
  await sh(`am broadcast -a kr.mydoc.testime.TYPE --es steps '${steps.join('|')}' --ei gap 110`);
  await sleep(steps.length * 110 + 600);
}

// ── 파일 열기: 파일 앱·카톡의 「열기」와 같은 VIEW 신호(또는 「공유」 SEND) ──
await sh('mkdir -p /sdcard/Documents/dt');
async function contentUri(name) {
  const dst = `/sdcard/Documents/dt/${name}`;
  for (let i = 0; i < 12; i++) {
    const q = await sh(`content query --uri content://media/external/file --projection _id --where "_display_name='${name}'"`);
    const id = q.match(/_id=(\d+)/)?.[1]; if (id) return `content://media/external/file/${id}`;
    if (i === 0 && !/Row|No result/.test(q)) log('미디어 목록 조회:', q.trim().slice(0, 200));
    // 미디어 목록에 넣어 달라고 요청(판마다 되는 방법이 달라 몇 가지)
    if (i === 2) log(await sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://${dst}"`));
    if (i === 4) log(await sh(`content call --uri content://media --method scan_file --arg "${dst}"`));
    await sleep(1000);
  }
  return null;
}
// 파일 앱 길이 안 될 때: 앱 화면에 파일을 직접 떨어뜨려 넘김(이후 고치기·저장·공유 시험은 그대로)
async function dropIntoApp(name) {
  const b64 = fs.readFileSync(`${FILES}/${name}`).toString('base64');
  await page.evaluate(([n, d]) => {
    const bin = atob(d), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([u8], n));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, [name, b64]);
}
async function waitOpened(ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = await page.evaluate(() => {
      const s = window.__docViewer, k = s.kind;
      const bad = (window.__t || []).find((x) => /못|없는|열 수/.test(x));
      if (bad) return 'fail:' + bad;
      if (k === 'pdf') return document.querySelectorAll('#pdfPages .page canvas').length ? 'ok' : '';
      if (k === 'hwp' || k === 'hwpx') return document.querySelectorAll('#hwpPages .hpage svg').length ? 'ok' : '';
      if (k === 'docx') return document.querySelector('#officeBody section.docx') ? 'ok' : '';
      if (k === 'xlsx') return document.querySelector('#officeBody table') ? 'ok' : '';
      if (k === 'pptx') return document.querySelector('#officeBody .pptx-box')?.style.zoom ? 'ok' : '';
      return '';
    });
    if (r) return r;
    await sleep(400);
  }
  return 'timeout';
}
async function openFile(name, mime, how = 'VIEW') {
  await page.evaluate(() => { window.__t = []; const s = window.__docViewer; s.dirty = false; });
  // /sdcard에 셸 cp로 써야(FUSE 경유) 미디어 목록에 바로 잡힌다
  await dev.push(fs.readFileSync(`${FILES}/${name}`), `/data/local/tmp/${name}`);
  await sh(`cp "/data/local/tmp/${name}" "/sdcard/Documents/dt/${name}"`);
  const uri = await contentUri(name);
  if (!uri) {
    result(name, '파일 앱에서 열기', false, '미디어 목록에 안 잡힘 → 앱에 직접 넘겨 계속');
    await dropIntoApp(name);
    const r = await waitOpened(); result(name, '열기(직접 넘김)', r === 'ok', r);
    await sleep(1200); return r === 'ok';
  }
  const intent = how === 'SEND'
    ? `am start -a android.intent.action.SEND -d ${uri} -t ${mime} --eu android.intent.extra.STREAM ${uri} --grant-read-uri-permission -n ${PKG}/.MainActivity`
    : `am start -a android.intent.action.VIEW -d ${uri} -t ${mime} --grant-read-uri-permission -n ${PKG}/.MainActivity`;
  log((await sh(intent)).trim());
  if (await answerDialog(true, 1200)) log('  새 파일 열기 묻는 창 → 확인');
  const t0 = Date.now(); const r = await waitOpened();
  result(name, `열기(${how === 'SEND' ? '공유로 받기' : '열기'})`, r === 'ok', `${r} ${Date.now() - t0}ms`);
  await sleep(1200);
  return r === 'ok';
}

// ── 저장·공유 ──
async function saveAndPull(name, saveAs = name) {
  await page.evaluate(() => { window.__t = []; });
  await tapSel('#btnSave');
  const t0 = Date.now();
  const t = await waitToast(/저장했어요|저장하지 못|꺼내지 못|불러오는 중/, 130000);
  log(`  저장 알림까지 ${Date.now() - t0}ms`);
  const ok = !!t && /저장했어요/.test(t);
  const savedName = t?.match(/「(.+?)」/)?.[1] || saveAs;
  let size = 0;
  try {
    execFileSync('adb', ['pull', `/sdcard/Download/${savedName}`, `${OUT}/saved/${savedName}`]);
    size = fs.statSync(`${OUT}/saved/${savedName}`).size;
  } catch (e) { log('pull 실패', savedName, String(e).slice(0, 200)); }
  result(name, '💾 저장', ok && size > 0, `${t || '알림 없음'} / 받은 크기 ${size}B`);
  await shot(`${name}_저장`);
  return savedName;
}
async function shareCheck(name) {
  await page.evaluate(() => { window.__t = []; });
  await tapSel('#btnShare');
  let found = false, pkg = '', xml = '';
  for (let i = 0; i < 20 && !found; i++) {
    await sleep(700);
    try { await sh('uiautomator dump /sdcard/ui.xml'); xml = await sh('cat /sdcard/ui.xml'); } catch { continue; }
    pkg = xml.match(/package="([^"]+)"/)?.[1] || '';
    found = /intentresolver|android:id\/resolver|chooser|Share|공유/i.test(xml) && pkg !== PKG;
  }
  await shot(`${name}_공유창`);
  const err = (await toasts()).find((x) => /공유하지 못/.test(x));
  result(name, '📤 공유 창', found && !err, `${pkg}${err ? ' ' + err : ''}`);
  await sh('input keyevent KEYCODE_BACK'); await sleep(1200);
  // 공유 창이 닫혔는지(앱으로 돌아왔는지)
  const top = (await sh('dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"')).trim();
  if (!top.includes(PKG)) { await sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500); }
}
async function leaveToHome() {
  await page.evaluate(() => { const s = window.__docViewer; s.dirty = false; if (s.drawPending) s.drawPending.cancel(); });
  await page.evaluate(() => { setTimeout(() => document.getElementById('btnHome')?.click(), 0); });
  await sleep(600);
  if (await answerDialog(true, 1500)) log('  나가기 묻는 창 → 확인');
  await sleep(400);
}
async function menu(label) {
  await tapSel('#btnMenu'); await sleep(500);
  const ok = await page.evaluate((l) => { const b = [...document.querySelectorAll('#menuList button')].find((x) => x.textContent.includes(l)); if (b) { b.click(); return true; } document.getElementById('menu').click(); return false; }, label);
  await sleep(600);
  return ok;
}

// ════════ 1. PDF: 보기·글자 고르기·형광펜·저장·공유 ════════
async function testPdf() {
  const f = '시험_계획.pdf';
  if (!await openFile(f, 'application/pdf')) return;
  await shot('pdf_보기');
  // 형광펜: 실제 손가락으로 문지르기
  if (await menu('형광펜')) {
    const r = await rectOf('#pdfPages .page');
    const [x1, y1] = P(r.x + r.w * 0.15, r.y + r.h * 0.2), [x2] = P(r.x + r.w * 0.75, 0);
    // 손가락 신호가 끝까지 들어오는지 기록(형광펜이 짧게 끊기는지 확인)
    await page.evaluate(() => {
      const c = (window.__pe = { n: {}, maxX: 0, minX: 1e9 });
      for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'lostpointercapture'])
        document.addEventListener(t, (e) => { c.n[t] = (c.n[t] || 0) + 1; const x = e.clientX ?? e.touches?.[0]?.clientX; if (x != null) { c.maxX = Math.max(c.maxX, x); c.minX = Math.min(c.minX, x); } }, true);
    });
    await sh(`input swipe ${x1} ${y1} ${x2} ${y1} 900`);
    await sleep(500);
    log('  손가락 신호', await page.evaluate(() => window.__pe), '목표 x', r.x + r.w * 0.15, '→', r.x + r.w * 0.75);
    await shot('pdf_형광펜칠함');
    await tapSel('#drawOk');
    const t = await waitToast(/넣었어요|못/, 20000);
    result(f, '형광펜 넣기', !!t && /넣었어요/.test(t), t || '');
  } else result(f, '형광펜 메뉴', false);
  await sleep(1500); await shot('pdf_형광펜후');
  const saved = await saveAndPull(f);
  await shareCheck(f);
  await leaveToHome();
  return saved;
}
// 편집 제한 PDF: 카톡 「공유 → 문서뷰어」 길로 받기 → 쪽 돌리기 → 저장
async function testRestrictedPdf() {
  const f = '시험_제한.pdf';
  if (!await openFile(f, 'application/pdf', 'SEND')) return;
  if (await menu('이 쪽 돌리기')) {
    const t = await waitToast(/돌렸어요|고칠 수 없|못/, 60000);
    result(f, '편집 제한 PDF 쪽 돌리기', !!t && /돌렸어요/.test(t), t || '');
  }
  await sleep(1500); await shot('제한pdf_돌린후');
  await saveAndPull(f);
  await leaveToHome();
}

// ════════ 2. 워드: 보기·문단 고치기(영문 키 + 한글 입력기)·저장·공유 ════════
async function testDocx() {
  const f = '시험_계획.docx';
  if (!await openFile(f, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) return;
  await shot('docx_보기');
  if (!await menu('고치기')) { result(f, '고치기 메뉴', false); return; }
  await sleep(800); await shot('docx_고치기화면');
  // 둘째 문단 끝을 손가락으로 눌러 커서 → 키보드로 글자 넣기
  const r = await page.evaluate(() => { const d = [...document.querySelectorAll('.docedit .para')].filter((x) => x.textContent.trim())[1]; d.scrollIntoView({ block: 'center' }); const b = d.getBoundingClientRect(); return { x: b.right - 6, y: b.top + b.height / 2 }; });
  await sleep(400); await tapCss(r.x, r.y); await sleep(1200);
  await sh('input keyevent KEYCODE_MOVE_END');
  await sh('input text "_PHONE_"'); await sleep(300);
  await typeKorean('폰시험'); await sleep(600);
  const now = await page.evaluate(() => [...document.querySelectorAll('.docedit .para')].filter((x) => x.textContent.trim())[1].innerText);
  result(f, '문단에 글자 넣기', /_PHONE_/.test(now) && /폰시험/.test(now), now.slice(-40));
  await shot('docx_고친후');
  await saveAndPull(f);
  await shareCheck(f);
  await leaveToHome();
}

// ════════ 3. 엑셀: 보기·칸 고치기·수식 칸 잠금·저장·공유 ════════
async function testXlsx() {
  const f = '시험_예산.xlsx';
  if (!await openFile(f, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) return;
  await shot('xlsx_보기');
  if (!await menu('고치기')) { result(f, '고치기 메뉴', false); return; }
  await sleep(600);
  const fx = await page.evaluate(() => ({ D3: document.querySelector('td[id$="-D3"]')?.className, edit: document.querySelector('td[id$="-D3"]')?.isContentEditable }));
  result(f, '수식 칸 잠금(D3)', /fx/.test(fx.D3 || '') && !fx.edit, JSON.stringify(fx));
  // B3(30000) 칸을 눌러 끝에 1 붙이기 → 300001
  const r = await rectOf('td[id$="-B3"]');
  await tapCss(r.x + r.w - 4, r.y + r.h / 2); await sleep(1000);
  await sh('input keyevent KEYCODE_MOVE_END'); await sh('input text "1"'); await sleep(300);
  // A5 칸 글자를 한글로 바꾸기: 끝에 붙이기
  const r2 = await rectOf('td[id$="-A5"]');
  await tapCss(r2.x + r2.w - 4, r2.y + r2.h / 2); await sleep(800);
  await sh('input keyevent KEYCODE_MOVE_END'); await typeKorean('추가'); await sleep(400);
  const v = await page.evaluate(() => ({ B3: document.querySelector('td[id$="-B3"]').innerText, A5: document.querySelector('td[id$="-A5"]').innerText, edits: window.__docViewer.xlEdits?.size }));
  result(f, '칸 고치기', /300001|30,0001/.test(v.B3.replace(/,/g, '')) && /추가/.test(v.A5), JSON.stringify(v));
  await shot('xlsx_고친후');
  await saveAndPull(f);
  await shareCheck(f);
  await leaveToHome();
}

// ════════ 4. PPT: 보기·저장·공유(고치기 없음) ════════
async function testPptx() {
  const f = '시험_발표.pptx';
  if (!await openFile(f, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')) return;
  await shot('pptx_보기1');
  const info = await page.evaluate(() => { const b = document.getElementById('officeBody'); return { sw: b.scrollWidth, cw: b.clientWidth, slides: b.querySelectorAll('.pptx-preview-slide-wrapper, .slide-wrapper, section').length }; });
  result(f, '화면 폭에 맞음', info.sw <= info.cw + 2, JSON.stringify(info));
  await page.evaluate(() => { const b = document.getElementById('officeBody'); b.scrollTop = b.scrollHeight * 0.6; }); await sleep(600);
  await shot('pptx_보기2');
  await saveAndPull(f);
  await shareCheck(f);
  await leaveToHome();
}

// ════════ 5. 한글: 보기·편집기·손가락 블록 지정·글자 넣기·저장·공유 ════════
async function testHwp(f, mime) {
  if (!await openFile(f, mime)) return;
  await shot(`${f}_보기`);
  await tapSel('#btnEdit');
  const t0 = Date.now();
  let ready = false;
  while (Date.now() - t0 < 150000) { ready = await page.evaluate(() => !!window.__docViewer.editorReady); if (ready) break; await sleep(1000); }
  result(f, '편집기 열림', ready, `${Date.now() - t0}ms ${(await toasts()).slice(-2).join(' / ')}`);
  if (!ready) { await shot(`${f}_편집기실패`); await leaveToHome(); return; }
  await sleep(2500);
  const fr = page.frames().find((x) => x.url().includes('edwardkim.github.io'));
  const injected = fr ? await fr.evaluate(() => !!window.__docTouchSelect) : false;
  result(f, '손가락 블록 도우미 들어감', injected, fr ? fr.url() : '편집기 틀 못 찾음');
  await shot(`${f}_편집기`);
  if (fr) {
    const fo = await frameOffset(fr);
    // 문서 맨 위로(앞 문서에서 내려가 있던 자리가 남아 있을 수 있음)
    await fr.evaluate(() => { const sc = document.querySelector('#scroll-container'); if (sc) sc.scrollTop = 0; });
    await sleep(800);
    // 문서 쪽 그림 자리(자리 잡을 때까지 두 번 재서 같으면)
    let pg = null;
    for (let k = 0; k < 20; k++) {
      const m = await fr.evaluate(() => { const sc = document.querySelector('#scroll-container'); const c = sc?.querySelector('canvas'); if (!c) return null; const r = c.getBoundingClientRect(), s = sc.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, st: s.top }; });
      if (m && pg && m.y === pg.y && m.h === pg.h && m.h > 100 && m.y >= m.st - 5) break;
      pg = m; await sleep(500);
    }
    log('  쪽 자리', pg, '틀 자리', fo);
    // 첫 줄(제목) 근처를 길게 눌렀다 오른쪽으로 끌기 = 블록 지정
    const sx = fo.x + pg.x + pg.w * 0.2, sy = fo.y + pg.y + pg.h * 0.085, ex = fo.x + pg.x + pg.w * 0.6;
    const [a, b] = P(sx, sy), [c] = P(ex, sy);
    await sh(`input motionevent DOWN ${a} ${b}`); await sleep(700);
    for (let k = 1; k <= 6; k++) { await sh(`input motionevent MOVE ${Math.round(a + (c - a) * k / 6)} ${b}`); await sleep(60); }
    await sh(`input motionevent UP ${c} ${b}`); await sleep(900);
    const sel = await page.evaluate(async () => { try { return await window.__docViewer.editor.getSelectionContext(); } catch (e) { return { err: e.message }; } });
    await shot(`${f}_블록지정`);
    const tlog = await fr.evaluate(() => (window.__dtsLog || []).join(' '));
    result(f, '손가락으로 블록 지정', sel?.collapsed === false || !!(sel?.hasSelection || (sel?.selectedText || '').length), JSON.stringify(sel).slice(0, 160) + ' | ' + tlog.slice(-200));
    await sh('input keyevent KEYCODE_ESCAPE'); await sleep(600); // 편집기 메뉴 닫기(뒤로 키는 앱이 받으므로 쓰지 않음)
    // 같은 자리 짧게 눌러 커서 → 글자 넣기(영문 키 + 한글 입력기)
    await sh(`input tap ${a} ${b}`); await sleep(900);
    await sh('input keyevent KEYCODE_MOVE_END');
    await sh('input text "_PHONE_"'); await sleep(400);
    await typeKorean('폰시험'); await sleep(800);
    const dirty = await page.evaluate(async () => { try { return (await window.__docViewer.editor.commands.context()).isDirty; } catch { return null; } });
    result(f, '편집기에 글자 넣기(고친 표시)', dirty === true, `isDirty=${dirty}`);
    await shot(`${f}_글자넣은후`);
  }
  // 뒤로 → 저장 안 했으면 물어보는지(키보드가 떠 있으면 첫 뒤로는 키보드만 내리므로 먼저 내림)
  await sh('input keyevent KEYCODE_ESCAPE'); await sleep(300);
  for (const fr2 of page.frames()) { try { await fr2.evaluate(() => document.activeElement?.blur?.()); } catch {} }
  await sleep(600);
  lastDialog = null;
  await sh('input keyevent KEYCODE_BACK'); await sleep(1500);
  await shot(`${f}_뒤로누름`);
  const tapped = await answerDialog(false); // 「취소」= 남아 있기
  const still = await page.evaluate(() => !!window.__docViewer.file);
  if (!tapped) log('  묻는 창 단추를 못 찾음');
  result(f, '저장 안 하고 뒤로 → 물어봄(남아 있기 고름)', !!lastDialog && /저장/.test(lastDialog) && still, lastDialog || '묻지 않음');
  await saveAndPull(f);
  await shareCheck(f);
  await page.evaluate(() => { window.__docViewer.dirty = false; });
  await leaveToHome();
}

const tests = [
  ['pdf', testPdf], ['제한pdf', testRestrictedPdf], ['docx', testDocx], ['xlsx', testXlsx], ['pptx', testPptx],
  ['hwp', () => testHwp('시험_보고.hwp', 'application/x-hwp')], ['hwpx', () => testHwp('시험_보고.hwpx', 'application/hwp+zip')],
];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
for (const [name, fn] of tests) {
  if (only && !only.includes(name)) continue;
  try { await fn(); } catch (e) { result(name, '시험 도중 오류', false, String(e?.stack || e).slice(0, 400)); try { await shot(`${name}_오류`); } catch {} try { await leaveToHome(); } catch {} }
}
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify({ view, results }, null, 1));
const ng = results.filter((r) => !r.ok);
log(`\n끝: ${results.length}개 중 실패 ${ng.length}개`);
for (const r of ng) log(' NG', r.file, r.step, r.note);
await dev.close();
process.exit(0);
