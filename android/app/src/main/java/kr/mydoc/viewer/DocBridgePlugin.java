package kr.mydoc.viewer;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.LayerDrawable;
import android.view.Gravity;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * 문서뷰어 앱 전용 기능: 다른 앱에서 넘어온 파일 받기, 다운로드 폴더에 저장,
 * 안드로이드 공유 창 열기, 소리 내어 읽기, 뒤로 가기 버튼.
 */
@CapacitorPlugin(name = "DocBridge")
public class DocBridgePlugin extends Plugin {

    private Intent pending;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private List<String> ttsWaiting = null;
    private String ttsLastId = "";

    @Override
    public void load() {
        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        if (hasListeners("backButton")) {
                            notifyListeners("backButton", new JSObject());
                        } else if (bridge.getWebView().canGoBack()) {
                            bridge.getWebView().goBack();
                        } else {
                            getActivity().finish();
                        }
                    }
                }
            );
        installTouchSelect();
        paintBarBackground();
    }

    // ── 한글 편집기(외부 rhwp 페이지)에 손가락 블록 지정 도우미 넣기 ──────
    // 편집기는 마우스 끌기로만 블록을 잡아서, 길게 누른 뒤 끌면 블록이 잡히게 하는 작은 스크립트를
    // 그 페이지(틀 안 iframe 포함)가 열릴 때 넣는다. 다른 사이트에는 넣지 않는다.
    // 웹 화면 부품(WebView)이 140판보다 오래되면 Capacitor가 화면을 상태 표시줄 아래로 내려 그 자리가 밝은 바탕으로 남고
    // 흰 시계·배터리 아이콘이 안 보인다 → 바탕을 위쪽 띠는 머리줄 파랑, 나머지는 화면 바탕색으로 칠해 둔다.
    private void paintBarBackground() {
        try {
            int id = getContext().getResources().getIdentifier("status_bar_height", "dimen", "android");
            int h = id > 0 ? getContext().getResources().getDimensionPixelSize(id) : 0;
            if (h <= 0) h = Math.round(32 * getContext().getResources().getDisplayMetrics().density);
            LayerDrawable bg = new LayerDrawable(new android.graphics.drawable.Drawable[] { new ColorDrawable(0xFFF1F5F9), new ColorDrawable(0xFF2563EB) });
            bg.setLayerGravity(1, Gravity.TOP | Gravity.FILL_HORIZONTAL);
            bg.setLayerHeight(1, h * 2); // 펀치홀 카메라·큰 상태 표시줄까지 넉넉히(웹 화면이 그 아래를 덮음)
            getActivity().runOnUiThread(() -> getActivity().getWindow().getDecorView().setBackground(bg));
        } catch (Exception e) {
            android.util.Log.w("DocBridge", "bar background", e);
        }
    }

    private void installTouchSelect() {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
            String js;
            try (InputStream in = getContext().getAssets().open("public/touch-select.js"); ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                js = new String(bo.toByteArray(), StandardCharsets.UTF_8);
            }
            WebViewCompat.addDocumentStartJavaScript(bridge.getWebView(), js, Collections.singleton("https://edwardkim.github.io"));
        } catch (Exception e) {
            android.util.Log.w("DocBridge", "touch-select 넣기 실패", e);
        }
    }

    // ── 다른 앱에서 '열기'·'공유'로 넘어온 파일 ─────────────────
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String action = intent == null ? null : intent.getAction();
        // 파일이 든 '열기'·'공유'만이 아니라 글·링크만 온 공유도 받아서 화면이 안내하게 한다
        if (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action)) return;
        pending = intent;
        notifyListeners("incoming", new JSObject(), true);
    }

    private static Uri fileUri(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) return intent.getData();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (u == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
                u = intent.getClipData().getItemAt(0).getUri();
            }
            return u;
        }
        return null;
    }

    @PluginMethod
    public void takeIncoming(PluginCall call) {
        final Intent intent = pending;
        pending = null;
        if (intent == null) {
            call.resolve(new JSObject());
            return;
        }
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        final Uri uri = fileUri(intent);
        if (uri == null) {
            JSObject r = new JSObject();
            r.put("notFile", true);
            call.resolve(r);
            return;
        }
        new Thread(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                String name = displayName(cr, uri);
                File dir = new File(getContext().getCacheDir(), "incoming");
                deleteTree(dir);
                dir.mkdirs();
                File out = new File(dir, "in.bin");
                try (InputStream in = cr.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
                    if (in == null) throw new IOException("파일을 열 수 없음");
                    copy(in, os);
                }
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                r.put("name", name);
                r.put("mime", cr.getType(uri));
                call.resolve(r);
            } catch (Exception e) {
                call.reject("받은 파일을 읽지 못했어요: " + e.getMessage());
            }
        }).start();
    }

    // ── 화면(JS)에서 만든 파일을 임시 폴더에 받기 ─────────────────
    @PluginMethod
    public void tempBegin(PluginCall call) {
        File root = new File(getContext().getCacheDir(), "out");
        // 1시간 지난 임시 파일 정리(방금 공유한 파일은 다른 앱이 아직 읽을 수 있어 남김)
        File[] olds = root.listFiles();
        if (olds != null) {
            long limit = System.currentTimeMillis() - 3600_000L;
            for (File d : olds) if (d.lastModified() < limit) deleteTree(d);
        }
        File dir = new File(root, String.valueOf(System.currentTimeMillis()));
        dir.mkdirs();
        File f = new File(dir, safeName(call.getString("name", "문서")));
        try {
            new FileOutputStream(f).close();
        } catch (IOException e) {
            call.reject(e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("path", f.getAbsolutePath());
        call.resolve(r);
    }

    @PluginMethod
    public void tempAppend(PluginCall call) {
        File f = checkedFile(call.getString("path"));
        if (f == null) {
            call.reject("임시 파일이 없어요");
            return;
        }
        try (FileOutputStream os = new FileOutputStream(f, true)) {
            os.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    // ── 공유 창 열기 ───────────────────────────────────
    @PluginMethod
    public void shareFile(PluginCall call) {
        File f = checkedFile(call.getString("path"));
        if (f == null) {
            call.reject("공유할 파일이 없어요");
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(shareMime(f.getName()));
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.setClipData(ClipData.newRawUri(f.getName(), uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(send, call.getString("title", "공유"));
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity()
            .runOnUiThread(() -> {
                try {
                    getActivity().startActivity(chooser);
                    call.resolve();
                } catch (Exception e) {
                    call.reject("공유 창을 열지 못했어요: " + e.getMessage());
                }
            });
    }

    // ── 다운로드 폴더에 저장 ────────────────────────────
    @PluginMethod
    public void saveFile(PluginCall call) {
        final File f = checkedFile(call.getString("path"));
        if (f == null) {
            call.reject("저장할 파일이 없어요");
            return;
        }
        new Thread(() -> {
            try {
                String name = f.getName();
                JSObject r = new JSObject();
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentResolver cr = getContext().getContentResolver();
                    SharedPreferences prefs = getContext().getSharedPreferences("saved", 0);
                    // 이 앱이 전에 같은 이름으로 저장한 파일이 있으면 덮어쓰기(사본이 쌓이지 않게)
                    String prev = prefs.getString(name, null);
                    if (prev != null) {
                        try {
                            Uri old = Uri.parse(prev);
                            try (InputStream in = new FileInputStream(f); OutputStream os = cr.openOutputStream(old, "wt")) {
                                if (os == null) throw new IOException("열 수 없음");
                                copy(in, os);
                            }
                            r.put("name", displayName(cr, old));
                            r.put("overwritten", true);
                            call.resolve(r);
                            return;
                        } catch (Exception gone) {
                            prefs.edit().remove(name).apply(); // 지워졌거나 앱을 다시 깔아서 못 쓰면 새로 저장
                        }
                    }
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, storeMime(name));
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IOException("저장 자리를 만들지 못했어요");
                    try (InputStream in = new FileInputStream(f); OutputStream os = cr.openOutputStream(uri)) {
                        if (os == null) throw new IOException("열 수 없음");
                        copy(in, os);
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    cr.update(uri, done, null, null);
                    prefs.edit().putString(name, uri.toString()).apply();
                    r.put("name", displayName(cr, uri));
                } else {
                    File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) throw new IOException("저장 공간이 없어요");
                    dir.mkdirs();
                    File out = new File(dir, name);
                    try (InputStream in = new FileInputStream(f); OutputStream os = new FileOutputStream(out)) {
                        copy(in, os);
                    }
                    r.put("name", out.getAbsolutePath());
                }
                call.resolve(r);
            } catch (Exception e) {
                call.reject("저장하지 못했어요: " + e.getMessage());
            }
        }).start();
    }

    // ── 소리 내어 읽기(안드로이드 음성) ─────────────────────
    @PluginMethod
    public void speak(PluginCall call) {
        final List<String> parts = new ArrayList<>();
        try {
            JSArray arr = call.getArray("parts", new JSArray());
            for (int i = 0; i < arr.length(); i++) parts.add(arr.getString(i));
        } catch (Exception e) {
            call.reject("읽을 글을 받지 못했어요");
            return;
        }
        getActivity()
            .runOnUiThread(() -> {
                if (tts == null) {
                    ttsWaiting = parts;
                    tts = new TextToSpeech(getContext(), (status) -> {
                        ttsReady = status == TextToSpeech.SUCCESS;
                        if (!ttsReady) {
                            notifyListeners("speakDone", new JSObject());
                            return;
                        }
                        tts.setLanguage(Locale.KOREAN);
                        tts.setOnUtteranceProgressListener(
                            new UtteranceProgressListener() {
                                @Override
                                public void onStart(String id) {}

                                @Override
                                public void onDone(String id) {
                                    if (ttsLastId.equals(id)) notifyListeners("speakDone", new JSObject());
                                }

                                @Override
                                public void onError(String id) {
                                    notifyListeners("speakDone", new JSObject());
                                }
                            }
                        );
                        if (ttsWaiting != null) {
                            speakNow(ttsWaiting);
                            ttsWaiting = null;
                        }
                    });
                } else if (ttsReady) {
                    speakNow(parts);
                } else {
                    ttsWaiting = parts;
                }
                call.resolve();
            });
    }

    private void speakNow(List<String> parts) {
        tts.setSpeechRate(1.05f);
        String base = "u" + System.currentTimeMillis() + "-";
        for (int i = 0; i < parts.size(); i++) {
            String id = base + i;
            ttsLastId = id;
            tts.speak(parts.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, id);
        }
        if (parts.isEmpty()) notifyListeners("speakDone", new JSObject());
    }

    @PluginMethod
    public void stopSpeak(PluginCall call) {
        ttsWaiting = null;
        if (tts != null) tts.stop();
        call.resolve();
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        call.resolve();
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        tts = null;
        super.handleOnDestroy();
    }

    // ── 도우미 ─────────────────────────────────────────
    private File checkedFile(String path) {
        if (path == null) return null;
        try {
            File f = new File(path).getCanonicalFile();
            File root = new File(getContext().getCacheDir(), "out").getCanonicalFile();
            if (!f.getPath().startsWith(root.getPath() + File.separator) || !f.isFile()) return null;
            return f;
        } catch (IOException e) {
            return null;
        }
    }

    private static String displayName(ContentResolver cr, Uri uri) {
        String name = null;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (i >= 0) name = c.getString(i);
                }
            } catch (Exception ignored) {}
        }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "문서";
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        return name;
    }

    private static String safeName(String n) {
        String s = n == null ? "" : n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        return s.isEmpty() ? "문서" : s;
    }

    private static String ext(String name) {
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
    }

    private static String shareMime(String name) {
        String e = ext(name);
        if (e.equals("hwp")) return "application/x-hwp";
        if (e.equals("hwpx")) return "application/hwp+zip";
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(e);
        return m != null ? m : "application/octet-stream";
    }

    // 다운로드 폴더용: 안드로이드가 모르는 형식(한글)은 이름이 바뀌지 않게 octet-stream으로
    private static String storeMime(String name) {
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext(name));
        return m != null ? m : "application/octet-stream";
    }

    private static void copy(InputStream in, OutputStream os) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }
}
