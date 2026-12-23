package com.decasaemcasa.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.DownloadListener;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginLoadException;
import com.getcapacitor.PluginManager;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final String FIREBASE_AUTH_PLUGIN_CLASS =
        "io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin";
    private static final String PUSH_NOTIFICATIONS_PLUGIN_CLASS =
        "com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin";

    @Override
    protected void load() {
        boolean firebaseReady = isNativeFirebaseReady();
        boolean googleSignInAvailable = hasClass("com.google.android.gms.auth.api.signin.GoogleSignIn");

        if (!firebaseReady || !googleSignInAvailable) {
            Logger.warn(
                "Firebase nativo indisponível na inicialização (firebaseReady=" +
                firebaseReady +
                ", googleSignInAvailable=" +
                googleSignInAvailable +
                "). Desabilitando plugins dependentes para evitar fechamento inesperado."
            );

            try {
                PluginManager loader = new PluginManager(getAssets());
                List<Class<? extends Plugin>> allPlugins = loader.loadPluginClasses();
                List<Class<? extends Plugin>> safePlugins = new ArrayList<>();

                for (Class<? extends Plugin> pluginClass : allPlugins) {
                    String className = pluginClass.getName();
                    if (FIREBASE_AUTH_PLUGIN_CLASS.equals(className) && (!firebaseReady || !googleSignInAvailable)) {
                        continue;
                    }
                    if (PUSH_NOTIFICATIONS_PLUGIN_CLASS.equals(className) && !firebaseReady) {
                        continue;
                    }
                    safePlugins.add(pluginClass);
                }

                bridgeBuilder.setPlugins(safePlugins);
            } catch (PluginLoadException ex) {
                Logger.error("Falha ao filtrar plugins dependentes do Firebase.", ex);
            }
        }

        super.load();

        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimetype,
                    long contentLength
                ) {
                    if (url == null || url.isEmpty()) {
                        return;
                    }
                    Uri uri = Uri.parse(url);
                    String scheme = uri.getScheme();
                    if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
                        return;
                    }
                    try {
                        Intent downloadIntent = new Intent(Intent.ACTION_VIEW, uri);
                        downloadIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(downloadIntent);
                    } catch (ActivityNotFoundException ex) {
                        Logger.warn("Nenhum aplicativo disponível para abrir o download: " + ex.getMessage());
                    }
                }
            });
        }
    }

    private boolean isNativeFirebaseReady() {
        int googleAppIdRes = getResources().getIdentifier("google_app_id", "string", getPackageName());
        if (googleAppIdRes == 0) {
            return false;
        }

        try {
            Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
            Method getAppsMethod = firebaseAppClass.getMethod("getApps", Context.class);
            Object apps = getAppsMethod.invoke(null, this);
            if (apps instanceof List<?>) {
                return !((List<?>) apps).isEmpty();
            }
        } catch (Throwable ex) {
            Logger.warn("Não foi possível verificar FirebaseApp.getApps(): " + ex.getMessage());
        }

        return false;
    }

    private boolean hasClass(String className) {
        try {
            Class.forName(className);
            return true;
        } catch (Throwable ex) {
            return false;
        }
    }
}
