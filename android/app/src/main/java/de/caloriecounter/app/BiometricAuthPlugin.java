package de.caloriecounter.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.inputmethod.InputMethodManager;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.Executor;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Local Capacitor Android plugin providing:
 * 1. Hardware-backed per-profile biometric unlock using AndroidX `BiometricPrompt`
 *    and `AndroidKeyStore` (`AES/GCM/NoPadding`, `setUserAuthenticationRequired(true)`).
 * 2. Reliable soft-keyboard display when focusing the password field on app launch.
 */
@CapacitorPlugin(name = "BiometricAuth")
public class BiometricAuthPlugin extends Plugin {

    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS_PREFIX = "cal_bio_";
    private static final String PREFS_NAME = "calorie_counter_biometrics";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BiometricManager manager = BiometricManager.from(getContext());
        int status = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        JSObject result = new JSObject();
        result.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
        call.resolve(result);
    }

    @PluginMethod
    public void hasEnrollment(PluginCall call) {
        String profileId = call.getString("profileId");
        JSObject result = new JSObject();
        if (profileId == null || profileId.isEmpty()) {
            result.put("enrolled", false);
            call.resolve(result);
            return;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean hasData =
            prefs.contains(cipherPrefKey(profileId)) &&
            prefs.contains(ivPrefKey(profileId)) &&
            keyExists(profileId);
        result.put("enrolled", hasData);
        call.resolve(result);
    }

    @PluginMethod
    public void enroll(PluginCall call) {
        String profileId = call.getString("profileId");
        String secret = call.getString("secret");
        String title = call.getString("title", "Biometric login");
        String subtitle = call.getString("subtitle");
        String negativeButton = call.getString("negativeButtonText", "Cancel");

        if (profileId == null || secret == null) {
            JSObject result = new JSObject();
            result.put("enrolled", false);
            result.put("cancelled", false);
            call.resolve(result);
            return;
        }

        AppCompatActivity activity = getActivity();
        if (activity == null) {
            JSObject result = new JSObject();
            result.put("enrolled", false);
            result.put("cancelled", true);
            call.resolve(result);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                deleteKeyAndPrefs(profileId);
                SecretKey key = generateBiometricKey(profileId);
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, key);

                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt(
                    activity,
                    executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(
                            @NonNull BiometricPrompt.AuthenticationResult authResult
                        ) {
                            try {
                                BiometricPrompt.CryptoObject cryptoObj = authResult.getCryptoObject();
                                if (cryptoObj == null || cryptoObj.getCipher() == null) {
                                    resolveEnroll(call, false, false);
                                    return;
                                }
                                Cipher authenticatedCipher = cryptoObj.getCipher();
                                byte[] encrypted = authenticatedCipher.doFinal(
                                    secret.getBytes(StandardCharsets.UTF_8)
                                );
                                byte[] iv = authenticatedCipher.getIV();

                                SharedPreferences prefs = getContext()
                                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                                prefs
                                    .edit()
                                    .putString(
                                        cipherPrefKey(profileId),
                                        Base64.encodeToString(encrypted, Base64.NO_WRAP)
                                    )
                                    .putString(
                                        ivPrefKey(profileId),
                                        Base64.encodeToString(iv, Base64.NO_WRAP)
                                    )
                                    .apply();

                                resolveEnroll(call, true, false);
                            } catch (Exception ex) {
                                deleteKeyAndPrefs(profileId);
                                resolveEnroll(call, false, false);
                            }
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            deleteKeyAndPrefs(profileId);
                            resolveEnroll(call, false, isCancelError(errorCode));
                        }
                    }
                );

                BiometricPrompt.PromptInfo.Builder infoBuilder = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText(negativeButton);
                if (subtitle != null && !subtitle.isEmpty()) {
                    infoBuilder.setSubtitle(subtitle);
                }

                prompt.authenticate(infoBuilder.build(), new BiometricPrompt.CryptoObject(cipher));
            } catch (Exception ex) {
                deleteKeyAndPrefs(profileId);
                resolveEnroll(call, false, false);
            }
        });
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        String profileId = call.getString("profileId");
        String title = call.getString("title", "Unlock");
        String subtitle = call.getString("subtitle");
        String negativeButton = call.getString("negativeButtonText", "Use password");

        if (profileId == null) {
            resolveUnlock(call, null, false);
            return;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String cipherB64 = prefs.getString(cipherPrefKey(profileId), null);
        String ivB64 = prefs.getString(ivPrefKey(profileId), null);
        if (cipherB64 == null || ivB64 == null) {
            resolveUnlock(call, null, false);
            return;
        }

        AppCompatActivity activity = getActivity();
        if (activity == null) {
            resolveUnlock(call, null, true);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                SecretKey key = loadKey(profileId);
                if (key == null) {
                    deleteKeyAndPrefs(profileId);
                    resolveUnlock(call, null, false);
                    return;
                }

                byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
                byte[] ciphertext = Base64.decode(cipherB64, Base64.NO_WRAP);

                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));

                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt(
                    activity,
                    executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(
                            @NonNull BiometricPrompt.AuthenticationResult authResult
                        ) {
                            try {
                                BiometricPrompt.CryptoObject cryptoObj = authResult.getCryptoObject();
                                if (cryptoObj == null || cryptoObj.getCipher() == null) {
                                    resolveUnlock(call, null, false);
                                    return;
                                }
                                byte[] decrypted = cryptoObj.getCipher().doFinal(ciphertext);
                                String secret = new String(decrypted, StandardCharsets.UTF_8);
                                resolveUnlock(call, secret, false);
                            } catch (Exception ex) {
                                resolveUnlock(call, null, false);
                            }
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            // Pressing Back or Negative Button closes the biometric query cleanly
                            resolveUnlock(call, null, isCancelError(errorCode));
                        }
                    }
                );

                BiometricPrompt.PromptInfo.Builder infoBuilder = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText(negativeButton);
                if (subtitle != null && !subtitle.isEmpty()) {
                    infoBuilder.setSubtitle(subtitle);
                }

                prompt.authenticate(infoBuilder.build(), new BiometricPrompt.CryptoObject(cipher));
            } catch (KeyPermanentlyInvalidatedException ex) {
                deleteKeyAndPrefs(profileId);
                resolveUnlock(call, null, false);
            } catch (Exception ex) {
                resolveUnlock(call, null, false);
            }
        });
    }

    @PluginMethod
    public void unenroll(PluginCall call) {
        String profileId = call.getString("profileId");
        if (profileId != null && !profileId.isEmpty()) {
            deleteKeyAndPrefs(profileId);
        }
        call.resolve();
    }

    /**
     * Prompts Android's InputMethodManager to show the soft keyboard for the focused
     * WebView input element (needed when focusing password inputs programmatically on launch).
     */
    @PluginMethod
    public void showKeyboard(PluginCall call) {
        AppCompatActivity activity = getActivity();
        if (activity != null && getBridge() != null && getBridge().getWebView() != null) {
            activity.runOnUiThread(() -> {
                getBridge().getWebView().requestFocus();
                InputMethodManager imm = (InputMethodManager) activity.getSystemService(
                    Context.INPUT_METHOD_SERVICE
                );
                if (imm != null) {
                    imm.showSoftInput(getBridge().getWebView(), InputMethodManager.SHOW_IMPLICIT);
                }
            });
        }
        call.resolve();
    }

    private boolean isCancelError(int errorCode) {
        return (
            errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
            errorCode == BiometricPrompt.ERROR_CANCELED
        );
    }

    private void resolveEnroll(PluginCall call, boolean enrolled, boolean cancelled) {
        JSObject result = new JSObject();
        result.put("enrolled", enrolled);
        result.put("cancelled", cancelled);
        call.resolve(result);
    }

    private void resolveUnlock(PluginCall call, String secret, boolean cancelled) {
        JSObject result = new JSObject();
        result.put("secret", secret);
        result.put("cancelled", cancelled);
        call.resolve(result);
    }

    private String keyAlias(String profileId) {
        return KEY_ALIAS_PREFIX + profileId;
    }

    private String cipherPrefKey(String profileId) {
        return "cipher_" + profileId;
    }

    private String ivPrefKey(String profileId) {
        return "iv_" + profileId;
    }

    private boolean keyExists(String profileId) {
        try {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            return ks.containsAlias(keyAlias(profileId));
        } catch (Exception ex) {
            return false;
        }
    }

    private SecretKey loadKey(String profileId) throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        return (SecretKey) ks.getKey(keyAlias(profileId), null);
    }

    private SecretKey generateBiometricKey(String profileId) throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            ANDROID_KEYSTORE
        );
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            keyAlias(profileId),
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }

    private void deleteKeyAndPrefs(String profileId) {
        try {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            String alias = keyAlias(profileId);
            if (ks.containsAlias(alias)) {
                ks.deleteEntry(alias);
            }
        } catch (Exception ignored) {
            // Ignore keystore deletion errors
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs
            .edit()
            .remove(cipherPrefKey(profileId))
            .remove(ivPrefKey(profileId))
            .apply();
    }
}
