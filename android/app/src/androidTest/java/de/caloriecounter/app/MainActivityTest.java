package de.caloriecounter.app;

import static org.junit.Assert.assertEquals;

import android.os.SystemClock;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Checks on a device that the packaged app starts and works together with the native code.
 *
 * WARNING: run this only on an emulator. Gradle uninstalls the app after instrumented tests,
 * which deletes all profiles stored on the device.
 */
@RunWith(AndroidJUnit4.class)
public class MainActivityTest {

    private static final long START_TIMEOUT_MS = 30_000;

    @Test
    public void usesTheReleasedPackageName() {
        assertEquals(
            "de.caloriecounter.app",
            InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName()
        );
    }

    @Test
    public void showsTheWebAppAndMatchesTheSystemBarsToItsTheme() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            waitForWebApp(scenario);

            scenario.onActivity(activity -> {
                activity.setAppTheme(MainActivity.THEME_DARK);
                assertLightSystemBars(activity, false);
                // A changed system setting must not replace the selected theme
                activity.onConfigurationChanged(activity.getResources().getConfiguration());
                assertLightSystemBars(activity, false);

                activity.setAppTheme(MainActivity.THEME_LIGHT);
                activity.onConfigurationChanged(activity.getResources().getConfiguration());
                assertLightSystemBars(activity, true);
            });
        }
    }

    /** Waits until React has rendered the first page, which proves that the bundle was packaged. */
    private static void waitForWebApp(ActivityScenario<MainActivity> scenario) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + START_TIMEOUT_MS;
        AtomicReference<String> hasInput = new AtomicReference<>();
        while (!"true".equals(hasInput.get()) && SystemClock.elapsedRealtime() < deadline) {
            CountDownLatch answered = new CountDownLatch(1);
            scenario.onActivity(activity ->
                activity
                    .getBridge()
                    .getWebView()
                    .evaluateJavascript("document.querySelector('#root input') !== null", result -> {
                        hasInput.set(result);
                        answered.countDown();
                    })
            );
            answered.await(5, TimeUnit.SECONDS);
            SystemClock.sleep(200);
        }
        assertEquals("The first page did not appear", "true", hasInput.get());
    }

    private static void assertLightSystemBars(MainActivity activity, boolean expected) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            activity.getWindow(),
            activity.getWindow().getDecorView()
        );
        assertEquals(expected, controller.isAppearanceLightStatusBars());
        assertEquals(expected, controller.isAppearanceLightNavigationBars());
    }
}
