// 안드로이드 앱(Capacitor)에서만 쓰는 기능: 파일 받기·저장·공유·읽어주기·뒤로 가기.
// 웹 주소(크롬)에서 열면 IS_APP=false이고 아래 앱 기능은 쓰지 않는다.
const C = window.Capacitor;
export const IS_APP = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
const B = IS_APP ? C.registerPlugin('DocBridge') : null;

function toBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}
// 파일을 앱 임시 폴더로 넘긴다(큰 파일은 3MB씩 나눠서)
async function toTemp(file) {
  const { path } = await B.tempBegin({ name: file.name || '문서' });
  const CHUNK = 3 * 1024 * 1024;
  for (let at = 0; at < file.size; at += CHUNK) {
    await B.tempAppend({ path, data: await toBase64(file.slice(at, at + CHUNK)) });
  }
  return path;
}
/** 휴대폰 '다운로드' 폴더에 저장. 같은 이름으로 전에 이 앱이 저장한 파일이 있으면 덮어쓴다. → { name } */
export async function appSave(file) { return B.saveFile({ path: await toTemp(file) }); }
/** 안드로이드 공유 창(카톡·메일 등)을 연다. 파일 형식 제한 없음. */
export async function appShare(file) { await B.shareFile({ path: await toTemp(file), title: file.name }); }

/** 카톡 등에서 '열기'·'공유'로 넘어온 파일 꺼내기(없으면 null, 파일이 아닌 글·링크면 'notFile') */
export async function appTakeIncoming() {
  const r = await B.takeIncoming();
  if (r?.notFile) return 'notFile';
  if (!r || !r.path) return null;
  const res = await fetch(C.convertFileSrc(r.path));
  if (!res.ok) throw new Error('받은 파일을 읽지 못했어요');
  const blob = await res.blob();
  return new File([blob], r.name || '문서', { type: r.mime || '' });
}
export function onIncoming(cb) { B.addListener('incoming', cb); }
export function onBack(cb) { B.addListener('backButton', cb); }
export function appExit() { return B.exitApp(); }

// 위쪽 상태 표시줄 글자는 흰색(파란 머리줄 위), 아래 줄은 기본
export function initAppLook() {
  const SB = window.capacitorExports?.SystemBars;
  SB?.setStyle({ bar: 'StatusBar', style: 'DARK' }).catch(() => {});
  SB?.setStyle({ bar: 'NavigationBar', style: 'LIGHT' }).catch(() => {});
}

// ── 소리 내어 읽기: 앱은 안드로이드 음성, 웹은 브라우저 음성 ──
const nativeSpeech = {
  speaking: false,
  async speak(parts) { this.speaking = true; await B.speak({ parts }); },
  async stop() { this.speaking = false; await B.stopSpeak(); },
};
if (IS_APP) B.addListener('speakDone', () => { nativeSpeech.speaking = false; });
const webSpeech = {
  get speaking() { return !!window.speechSynthesis?.speaking; },
  speak(parts) {
    const ss = window.speechSynthesis;
    if (!ss) throw new Error('이 브라우저는 읽어주기를 못 해요.');
    const voice = ss.getVoices().find((v) => v.lang?.startsWith('ko'));
    for (const p of parts) {
      const u = new SpeechSynthesisUtterance(p); u.lang = 'ko-KR'; if (voice) u.voice = voice; u.rate = 1.05;
      ss.speak(u);
    }
  },
  stop() { window.speechSynthesis?.cancel(); },
};
export const speech = IS_APP ? nativeSpeech : webSpeech;
