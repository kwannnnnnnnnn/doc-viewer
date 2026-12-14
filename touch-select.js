// 한글 편집기(rhwp studio) 손가락 블록 지정 도우미
// 편집기는 마우스로 끌어야 블록이 잡히는데, 휴대폰에서 손가락으로 끌면 화면만 넘어간다.
// → 글자 위를 길게 누르면(약 0.4초) 그 자리부터 블록 시작, 그대로 끌면 블록이 늘어난다.
//   길게 눌렀다 그냥 떼면 그 낱말이 잡힌다. 떼고 나면 복사·오려두기 등 메뉴가 뜬다.
// 안드로이드 앱이 편집기 페이지(edwardkim.github.io)에만 문서 시작 때 넣는다(DocBridgePlugin).
(() => {
  if (window.__docTouchSelect) return;
  window.__docTouchSelect = true;
  const dlog = (window.__dtsLog = []); const L = (m) => { dlog.push(m); if (dlog.length > 40) dlog.shift(); }; // 시험·문제 확인용 짧은 기록
  const LONG = 420, SLOP = 10, EDGE = 32;
  let timer = 0, sx = 0, sy = 0, lx = 0, ly = 0, selecting = false, dragged = false, ours = false;

  const area = () => document.getElementById('scroll-container');
  const inArea = (el) => !!(el && el.closest && el.closest('#scroll-container'));
  const mouse = (type, x, y, opt = {}) => {
    const el = document.elementFromPoint(x, y) || area() || document.body;
    el.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, screenX: x, screenY: y,
      button: opt.button ?? 0, buttons: type === 'mouseup' || type === 'click' || type === 'dblclick' ? 0 : (opt.button === 2 ? 2 : 1),
      detail: opt.detail ?? 1,
    }));
  };
  const key = (k, o = {}) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true, ...o }));
  const reset = () => { clearTimeout(timer); timer = 0; selecting = false; dragged = false; };

  addEventListener('touchstart', (e) => {
    reset(); ours = false;
    if (e.touches.length !== 1 || !inArea(e.target)) { L('ts-skip:' + (e.target?.id || e.target?.tagName)); return; }
    const t = e.touches[0]; sx = lx = t.clientX; sy = ly = t.clientY;
    timer = setTimeout(() => {
      timer = 0; selecting = true; ours = true; L('long@' + Math.round(sx) + ',' + Math.round(sy));
      try { navigator.vibrate?.(12); } catch {}
      mouse('mousedown', sx, sy);
      mouse('mousemove', sx, sy);
    }, LONG);
  }, { capture: true, passive: true });

  addEventListener('touchmove', (e) => {
    if (e.touches.length !== 1) { if (selecting) { mouse('mouseup', lx, ly); } reset(); return; }
    const t = e.touches[0];
    if (!selecting) {
      if (timer && Math.hypot(t.clientX - sx, t.clientY - sy) > SLOP) { clearTimeout(timer); timer = 0; L('scroll'); } // 끌어서 넘기는 중
      return;
    }
    e.preventDefault(); e.stopPropagation();
    lx = t.clientX; ly = t.clientY; dragged = dragged || Math.hypot(lx - sx, ly - sy) > 4;
    // 화면 위·아래 끝에 손가락이 닿으면 저절로 넘기기
    const sc = area();
    if (sc) {
      const r = sc.getBoundingClientRect();
      if (ly < r.top + EDGE) sc.scrollTop -= 18; else if (ly > r.bottom - EDGE) sc.scrollTop += 18;
    }
    mouse('mousemove', lx, ly);
  }, { capture: true, passive: false });

  const finish = (e) => {
    if (timer) { clearTimeout(timer); timer = 0; }
    if (!selecting) return;
    e.preventDefault(); e.stopPropagation();
    mouse('mouseup', lx, ly); L('up' + (dragged ? '-drag' : '-word'));
    if (!dragged) { // 길게 눌렀다 뗌 → 그 낱말 잡기(한 칸 오른쪽 → 낱말 처음 → 낱말 끝까지 블록)
      key('ArrowRight'); key('ArrowLeft', { ctrlKey: true }); key('ArrowRight', { ctrlKey: true, shiftKey: true });
    }
    const x = lx, y = ly;
    reset();
    // 잡은 뒤 메뉴(오려두기·복사·붙이기·글자 모양 …)
    setTimeout(() => { ours = false; mouse('contextmenu', x, y, { button: 2 }); }, 60);
  };
  addEventListener('touchend', finish, { capture: true, passive: false });
  addEventListener('touchcancel', finish, { capture: true, passive: false });

  // 두 손가락: 벌리면 확대, 오므리면 축소(편집기 아래쪽 확대·축소 단추를 대신 눌러 줌)
  let pd = 0;
  const pdist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  addEventListener('touchstart', (e) => { if (e.touches.length === 2 && inArea(e.target)) pd = pdist(e.touches); }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    if (!pd || e.touches.length !== 2) return;
    e.preventDefault();
    const d = pdist(e.touches);
    if (d / pd > 1.18) { pd = d; document.getElementById('sb-zoom-in')?.click(); }
    else if (d / pd < 0.85) { pd = d; document.getElementById('sb-zoom-out')?.click(); }
  }, { capture: true, passive: false });
  addEventListener('touchend', (e) => { if (e.touches.length < 2) pd = 0; }, { capture: true, passive: true });

  // 길게 누를 때 휴대폰이 띄우는 기본 메뉴·글자 선택은 막는다(편집기 메뉴와 겹침)
  addEventListener('contextmenu', (e) => {
    if ((selecting || timer || ours) && e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  const css = () => {
    const s = document.createElement('style');
    s.textContent = '#scroll-container,#scroll-container *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}';
    (document.head || document.documentElement).appendChild(s);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', css); else css();
})();
