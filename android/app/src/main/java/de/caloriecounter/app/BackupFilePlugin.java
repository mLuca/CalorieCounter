package de.caloriecounter.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Local Capacitor plugin that saves a backup to a place chosen in Android's "Save as" dialog.
 * The dialog grants access to that one file, so no storage permission is needed.
 */
@CapacitorPlugin(name = "BackupFile")
public class BackupFilePlugin extends Plugin {

    /**
     * Kept on this side, so the web app can only write to a file the user has just chosen.
     * Set on the main thread and read on Capacitor's plugin thread.
     */
    private final AtomicReference<Uri> destination = new AtomicReference<>();

    /** Must not receive the contents: see NativeAndroidBackupFileService in the web app. */
    @PluginMethod
    public void chooseDestination(PluginCall call) {
        destination.set(null);
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json")
            .putExtra(Intent.EXTRA_TITLE, call.getString("fileName", "backup.json"));
        try {
            startActivityForResult(call, intent, "onDestinationChosen");
        } catch (ActivityNotFoundException ex) {
            call.reject("No app can save files", ex);
        }
    }

    @ActivityCallback
    private void onDestinationChosen(PluginCall call, ActivityResult activityResult) {
        if (call == null) {
            return;
        }
        Intent data = activityResult.getData();
        Uri chosen = null;
        if (activityResult.getResultCode() == Activity.RESULT_OK && data != null) {
            chosen = data.getData();
        }
        destination.set(chosen);
        JSObject result = new JSObject();
        result.put("chosen", chosen != null);
        call.resolve(result);
    }

    @PluginMethod
    public void write(PluginCall call) {
        String contents = call.getString("contents");
        // Each choice allows a single write
        Uri uri = destination.getAndSet(null);
        if (contents == null || uri == null) {
            call.reject("No destination or contents");
            return;
        }

        ContentResolver resolver = getContext().getContentResolver();
        boolean opened = false;
        // "wt" truncates: otherwise the end of a longer, overwritten file would remain
        try (OutputStream stream = resolver.openOutputStream(uri, "wt")) {
            if (stream == null) {
                throw new IOException("Destination cannot be opened");
            }
            opened = true;
            stream.write(contents.getBytes(StandardCharsets.UTF_8));
            stream.flush();
        } catch (Exception ex) {
            // Do not leave an incomplete backup behind, but keep an older one that is still intact
            if (opened || isEmpty(resolver, uri)) {
                deleteQuietly(resolver, uri);
            }
            call.reject("Backup could not be written", ex);
            return;
        }
        call.resolve();
    }

    private boolean isEmpty(ContentResolver resolver, Uri uri) {
        String[] columns = { OpenableColumns.SIZE };
        try (Cursor cursor = resolver.query(uri, columns, null, null, null)) {
            return (
                cursor != null &&
                cursor.moveToFirst() &&
                !cursor.isNull(0) &&
                cursor.getLong(0) == 0
            );
        } catch (Exception ex) {
            return false;
        }
    }

    private void deleteQuietly(ContentResolver resolver, Uri uri) {
        try {
            DocumentsContract.deleteDocument(resolver, uri);
        } catch (Exception ignored) {
            // Not every storage provider supports deleting
        }
    }
}
