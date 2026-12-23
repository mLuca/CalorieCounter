package de.caloriecounter.app;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/**
 * Main Capacitor Android Activity.
 *
 * Explicitly applies Android system-bar, display-cutout, and IME (keyboard) window
 * insets to the WebView so the Android status bar (clock, battery, notifications)
 * and bottom navigation bar never overlap the web UI—including on Android 15+ where
 * edge-to-edge rendering is enforced by default.
 */
public class MainActivity extends BridgeActivity {

    static final String THEME_LIGHT = "light";
    static final String THEME_DARK = "dark";
    static final String THEME_SYSTEM = "system";

    /** Theme selected in the app; the web app reports it after every start. */
    private String appTheme = THEME_SYSTEM;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackupFilePlugin.class);
        registerPlugin(BiometricAuthPlugin.class);
        registerPlugin(SystemBarsPlugin.class);
        super.onCreate(savedInstanceState);
        applySystemBarAppearance();
        applyWebViewWindowInsets();
        evictStaleServiceWorkers();
    }

    /**
     * Clears WebView HTTP cache and unregisters any legacy PWA Service Worker on Android
     * without touching IndexedDB or localStorage (so encrypted user profiles remain intact).
     * Guarantees APK updates always execute the freshly bundled JS assets on first launch.
     */
    private void evictStaleServiceWorkers() {
        if (bridge == null || bridge.getWebView() == null) {
            return;
        }

        bridge.getWebView().clearCache(true);
        bridge.addWebViewListener(
            new WebViewListener() {
                private boolean cleaned = false;

                @Override
                public void onPageLoaded(WebView webView) {
                    if (cleaned) {
                        return;
                    }
                    cleaned = true;
                    String script =
                        "(function(){" +
                        "if(!('serviceWorker' in navigator))return;" +
                        "var hadCtrl=!!navigator.serviceWorker.controller;" +
                        "navigator.serviceWorker.getRegistrations().then(function(regs){" +
                        "if(!regs.length&&!hadCtrl)return;" +
                        "return Promise.all(regs.map(function(r){return r.unregister();}))" +
                        ".then(function(){" +
                        "if('caches' in window){return caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));});}" +
                        "}).then(function(){if(hadCtrl){location.reload();}});" +
                        "});" +
                        "})();";
                    webView.evaluateJavascript(script, null);
                }
            }
        );
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarAppearance();
    }

    /** Applies the theme selected in the app. Must be called on the UI thread. */
    void setAppTheme(String theme) {
        appTheme = theme;
        applySystemBarAppearance();
    }

    /** An explicit light or dark theme always wins over the night mode of the system. */
    private boolean isDarkMode() {
        if (THEME_DARK.equals(appTheme)) {
            return true;
        }
        if (THEME_LIGHT.equals(appTheme)) {
            return false;
        }
        int nightModeFlags =
            getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return nightModeFlags == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * Matches the status and navigation bar to the theme. With edge-to-edge rendering the bars
     * are transparent and the WebView is inset, so their color is the window background.
     */
    private void applySystemBarAppearance() {
        boolean isDarkMode = isDarkMode();
        getWindow().setBackgroundDrawableResource(
            isDarkMode ? R.color.window_background_dark : R.color.window_background_light
        );

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            getWindow(),
            getWindow().getDecorView()
        );
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDarkMode);
            controller.setAppearanceLightNavigationBars(!isDarkMode);
        }
    }

    /**
     * Offsets the WebView by system bar + cutout insets (and soft keyboard height at the
     * bottom) and consumes those insets so web content starts cleanly below the status bar.
     */
    private void applyWebViewWindowInsets() {
        if (bridge == null || bridge.getWebView() == null) {
            return;
        }

        View webView = bridge.getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            Insets systemBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

            ViewGroup.LayoutParams rawParams = view.getLayoutParams();
            if (rawParams instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams marginParams = (ViewGroup.MarginLayoutParams) rawParams;
                marginParams.leftMargin = systemBars.left;
                marginParams.topMargin = systemBars.top;
                marginParams.rightMargin = systemBars.right;
                marginParams.bottomMargin = Math.max(systemBars.bottom, ime.bottom);
                view.setLayoutParams(marginParams);
            }

            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(webView);
    }
}
