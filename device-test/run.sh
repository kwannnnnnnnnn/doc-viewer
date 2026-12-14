#!/bin/bash
# 에뮬레이터 안에서: 디버그 앱 설치 → 화면 켜 두기 → 시험 실행
set -x
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell svc power stayon true
adb shell settings put system screen_off_timeout 1800000
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell cmd uimode night no || true
node device-test/run.mjs
