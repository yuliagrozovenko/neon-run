package ru.yuliagrozovenko.neonprobe;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Инструмент без Activity, сети и действий: только два показателя нашей QA-игры.
// Дерево и текст других окон не записываются ни в память отчёта, ни на диск.
public final class RacingReadings extends Instrumentation {
    private static final String GAME = "ru.yuliagrozovenko.neonrun.qa";
    private static final int CASE = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;
    private static final Pattern NITRO = Pattern.compile("^Нитро, заряд (\\d{1,3})%$", CASE);
    private static final Pattern METERS = Pattern.compile("^До финиша: (\\d{1,6}) м$", CASE);
    private int charge, meters, seen;
    private Rect touch;

    @Override public void onCreate(Bundle ignored) {
        super.onCreate(ignored);
        start();
    }

    private void scan(AccessibilityNodeInfo node, int depth) {
        if (depth > 32 || ++seen > 3072 || !GAME.contentEquals(
                node.getPackageName() == null ? "" : node.getPackageName())) return;
        if (node.isVisibleToUser()) {
            for (CharSequence label : new CharSequence[]{node.getText(), node.getContentDescription()}) {
                if (label == null) continue;
                Matcher nitro = NITRO.matcher(label), distance = METERS.matcher(label);
                if (nitro.matches() && node.isEnabled() && (node.isClickable() ||
                        "android.widget.Button".equals(String.valueOf(node.getClassName())))) {
                    Rect bounds = new Rect();
                    node.getBoundsInScreen(bounds);
                    if (!bounds.isEmpty()) {
                        charge = Integer.parseInt(nitro.group(1));
                        touch = bounds;
                    }
                }
                if (distance.matches()) meters = Integer.parseInt(distance.group(1));
            }
        }
        for (int i = 0; i < node.getChildCount() && seen < 3072; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                try { scan(child, depth + 1); } finally { child.recycle(); }
            }
        }
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        // Не ждём глобального idle: метр меняется каждый кадр и гонка длится 28 секунд.
        UiAutomation ui = getUiAutomation();
        long until = SystemClock.uptimeMillis() + 3000;
        do {
            charge = meters = -1; touch = null; seen = 0;
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null) {
                try { scan(root, 0); } finally { root.recycle(); }
            }
            if (touch != null && charge >= 0 && charge <= 100 && meters > 0) {
                result.putString("neonReading", charge + "," + meters + "," + touch.left + "," +
                        touch.top + "," + touch.right + "," + touch.bottom);
                finish(Activity.RESULT_OK, result);
                return;
            }
            SystemClock.sleep(80);
        } while (SystemClock.uptimeMillis() < until);
        result.putString("neonError", "No visible measurements in QA race");
        finish(Activity.RESULT_CANCELED, result);
    }
}
