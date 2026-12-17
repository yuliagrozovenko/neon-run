package ru.yuliagrozovenko.neonrun;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private WebView game;
    private FrameLayout stage;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        stage = new FrameLayout(this);
        stage.setBackgroundColor(Color.rgb(17, 13, 48));
        setContentView(stage);
        if (Build.VERSION.SDK_INT >= 30) Insets.apply(this);
        if (Build.VERSION.SDK_INT >= 33) Back.register(this);
        try (InputStream input = getAssets().open("index.html")) {
            String html = readHtml(input);
            game = new WebView(this);
            stage.addView(game);
            game.setBackgroundColor(Color.TRANSPARENT);
            game.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
            WebSettings settings = game.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setBlockNetworkLoads(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setMediaPlaybackRequiresUserGesture(true);
            game.setDownloadListener((url, agent, disposition, mime, size) -> {});
            game.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                    return true;
                }
                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (view == game) showError();
                    return true;
                }
            });
            // Весь клиент в APK; .invalid задаёт стабильный origin для DOM Storage.
            // Навигации, сетевых запросов и доступных коду JS методов Java нет.
            game.loadDataWithBaseURL("https://neon.invalid/", html, "text/html", "UTF-8", null);
        } catch (IOException | RuntimeException error) {
            showError();
        }
    }

    private static String readHtml(InputStream input) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        for (int n; (n = input.read(buffer)) != -1;) out.write(buffer, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private void showError() {
        dispose();
        TextView error = new TextView(this);
        error.setGravity(Gravity.CENTER);
        error.setTextColor(Color.WHITE);
        error.setPadding(48, 48, 48, 48);
        error.setText("Заезд не загрузился. Обновите Android System WebView или Chrome. Нажмите здесь, чтобы повторить.");
        error.setOnClickListener(v -> recreate());
        stage.addView(error);
    }

    private void dispose() {
        WebView old = game;
        game = null;
        if (old != null) {
            stage.removeView(old);
            old.destroy();
        }
    }

    @Override protected void onPause() {
        if (game != null) {
            game.evaluateJavascript("window.neonAndroid && window.neonAndroid.sleep()", null);
            game.onPause();
        }
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (game != null) game.onResume();
    }

    @Override public void onBackPressed() {
        navigate();
    }

    private void navigate() {
        WebView view = game;
        if (view == null) {
            finish();
            return;
        }
        // Ответ приходит асинхронно: устаревший WebView после пересоздания
        // не должен закрыть текущий экран игры.
        view.evaluateJavascript("!!(window.neonAndroid && window.neonAndroid.back())", consumed -> {
            if (game == view && !"true".equals(consumed)) finish();
        });
    }

    @Override protected void onDestroy() {
        dispose();
        super.onDestroy();
    }

    // Классы новых API не загружаются на старых телефонах.
    private static final class Back {
        static void register(MainActivity host) {
            host.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, host::navigate);
        }
    }

    private static final class Insets {
        static void apply(MainActivity host) {
            host.getWindow().setDecorFitsSystemWindows(false);
            host.stage.setOnApplyWindowInsetsListener((view, insets) -> {
                int mask = android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout();
                android.graphics.Insets margin = insets.getInsets(mask);
                view.setPadding(margin.left, margin.top, margin.right, margin.bottom);
                return insets;
            });
            host.stage.requestApplyInsets();
        }
    }
}
