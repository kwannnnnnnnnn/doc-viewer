package kr.mydoc.testime;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputConnection;
import android.widget.TextView;

/**
 * 시험 전용 키보드. 삼성·지보드 한글 자판이 하는 것과 같은 방식으로 글자를 넣는다:
 * 조합 중인 글자는 setComposingText(ㅍ → 포 → 폰), 다 된 글자는 commitText.
 * adb shell am broadcast -a kr.mydoc.testime.TYPE --es steps 'C:ㅍ|C:포|C:폰|M:폰'
 *   C:글자 = 조합 중 글자 바꾸기, M:글자 = 확정, F = 조합 끝내기, K:숫자 = 키 누르기(KeyEvent 코드)
 */
public class TestIme extends InputMethodService {
    private static final String TAG = "TestIme";
    private final Handler h = new Handler(Looper.getMainLooper());
    private BroadcastReceiver rx;

    @Override
    public void onCreate() {
        super.onCreate();
        rx = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                String steps = i.getStringExtra("steps");
                int gap = i.getIntExtra("gap", 90);
                if (steps != null) run(steps.split("\\|"), gap);
            }
        };
        IntentFilter f = new IntentFilter("kr.mydoc.testime.TYPE");
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(rx, f, Context.RECEIVER_EXPORTED);
        else registerReceiver(rx, f);
    }

    @Override
    public void onDestroy() {
        try { unregisterReceiver(rx); } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override
    public View onCreateInputView() {
        TextView v = new TextView(this);
        v.setText("시험 키보드");
        v.setGravity(Gravity.CENTER);
        v.setBackgroundColor(Color.rgb(226, 232, 240));
        v.setHeight(Math.round(180 * getResources().getDisplayMetrics().density));
        return v;
    }

    private void run(String[] steps, int gap) {
        for (int k = 0; k < steps.length; k++) {
            final String s = steps[k];
            h.postDelayed(() -> apply(s), (long) gap * k);
        }
    }

    private void apply(String s) {
        InputConnection ic = getCurrentInputConnection();
        if (ic == null) { Log.w(TAG, "입력 칸 없음: " + s); return; }
        if (s.startsWith("C:")) ic.setComposingText(s.substring(2), 1);
        else if (s.startsWith("M:")) ic.commitText(s.substring(2), 1);
        else if (s.equals("F")) ic.finishComposingText();
        else if (s.startsWith("K:")) sendDownUpKeyEvents(Integer.parseInt(s.substring(2)));
        Log.i(TAG, "step " + s);
    }
}
