# Atualizacao por dentro (igual Assistente de Entregas): plugin AppUpdate baixa APK e abre instalador.
import pathlib, re, sys
root = pathlib.Path.cwd()
if not (root / 'android').exists() and (root.parent / 'android').exists():
    root = root.parent
main_files = list((root / 'android/app/src/main/java').rglob('MainActivity.*'))
if not main_files:
    sys.exit('MainActivity nao encontrada')
main = main_files[0]
src = main.read_text()
pkg = re.search(r'package\s+([\w.]+)', src).group(1)
java = '''package __PKG__;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import java.io.*;
import java.net.*;
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
  @PluginMethod public void downloadAndInstall(PluginCall call) {
    String url = call.getString("url");
    if (url == null) { call.reject("URL do APK ausente"); return; }
    Context ctx = getContext();
    if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
      Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(i);
      call.reject("Permita instalar apps deste app e toque em Atualizar novamente."); return;
    }
    new Thread(() -> {
      try {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true); c.setConnectTimeout(30000); c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "AppUpdate"); c.connect();
        int total = c.getContentLength();
        File out = new File(ctx.getCacheDir(), "update.apk");
        try (InputStream in = c.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
          byte[] buf = new byte[65536]; int n; long done = 0;
          while ((n = in.read(buf)) > 0) { fos.write(buf, 0, n); done += n;
            if (total > 0) { JSObject r = new JSObject(); r.put("progress", (int)(done * 100 / total)); notifyListeners("downloadProgress", r); } }
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i); call.resolve();
      } catch (Exception e) { call.reject("Falha ao baixar/instalar: " + e.getMessage()); }
    }).start();
  }
}
'''.replace('__PKG__', pkg)
(main.parent / 'AppUpdatePlugin.java').write_text(java)
if 'AppUpdatePlugin' not in src:
    if main.suffix == '.kt':
        src = src.replace('super.onCreate(savedInstanceState)', 'registerPlugin(AppUpdatePlugin::class.java)\n        super.onCreate(savedInstanceState)', 1)
    else:
        src = src.replace('super.onCreate(savedInstanceState);', 'registerPlugin(AppUpdatePlugin.class);\n        super.onCreate(savedInstanceState);', 1)
    main.write_text(src)
manifest = root / 'android/app/src/main/AndroidManifest.xml'
m = manifest.read_text()
if 'REQUEST_INSTALL_PACKAGES' not in m:
    m = m.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application', 1)
if '.fileprovider' not in m:
    provider = ('<provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.fileprovider" android:exported="false" android:grantUriPermissions="true">'
                '<meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths" /></provider>\n    ')
    m = m.replace('</application>', provider + '</application>', 1)
manifest.write_text(m)
xml_dir = root / 'android/app/src/main/res/xml'
xml_dir.mkdir(parents=True, exist_ok=True)
(xml_dir / 'file_paths.xml').write_text('<?xml version="1.0" encoding="utf-8"?>\n<paths><cache-path name="cache" path="." /><files-path name="files" path="." /></paths>\n')
print('AppUpdate plugin ok:', pkg)
