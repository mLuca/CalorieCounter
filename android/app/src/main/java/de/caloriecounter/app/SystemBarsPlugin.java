package de.caloriecounter.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Local Capacitor plugin that tells {@link MainActivity} which theme is selected in the app, so
 * the status and navigation bar match it.
 */
@CapacitorPlugin(name = "SystemBars")
public class SystemBarsPlugin extends Plugin {

    @PluginMethod
    public void setTheme(PluginCall call) {
        String theme = call.getString("theme", MainActivity.THEME_SYSTEM);
        // There is no activity while the app is being closed
        if (!(getActivity() instanceof MainActivity)) {
            call.resolve();
            return;
        }
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.setAppTheme(theme);
            call.resolve();
        });
    }
}
