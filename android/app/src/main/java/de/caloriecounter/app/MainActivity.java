package de.caloriecounter.app;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * Main Capacitor Android Activity.
 *
 * Explicitly applies Android system-bar, display-cutout, and IME (keyboard) window
 * insets to the WebView so the Android status bar (clock, battery, notifications)
 * and bottom navigation bar never overlap the web UI—including on Android 15+ where
 * edge-to-edge rendering is enforced by default.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BiometricAuthPlugin.class);
        super.onCreate(savedInstanceState);
        applySystemBarAppearance();
        applyWebViewWindowInsets();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarAppearance();
    }

    /**
     * Matches status bar and navigation bar icon contrast to the current system night mode
     * so icons remain legible against the activity window background.
     */
    private void applySystemBarAppearance() {
        int nightModeFlags =
            getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isDarkMode = nightModeFlags == Configuration.UI_MODE_NIGHT_YES;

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
