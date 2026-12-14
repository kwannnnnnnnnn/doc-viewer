#!/bin/bash
# 에뮬레이터 안에서: 디버그 앱 설치 → 화면 켜 두기 → 시험 실행
set -x
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell svc power stayon true
adb shell settings put system screen_off_timeout 1800000
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb shell settings put secure show_ime_with_hard_keyboard 1
# 시험 키보드(한글 조합을 진짜 키보드처럼 넣음) 깔고 고르기
adb install -r device-test/ime/build/outputs/apk/debug/*.apk
for i in $(seq 1 30); do adb shell ime list -a -s | grep -q testime && break; sleep 2; done
adb shell ime list -a -s
adb shell ime enable kr.mydoc.testime/.TestIme
adb shell ime set kr.mydoc.testime/.TestIme
adb shell cmd uimode night no || true
node device-test/run.mjs
