package org.suixing.emulatortest;
import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.ConsoleMessage;

// Test-only activity with no JS bridge, no user data and a fixed loopback URL.
public final class Smoke extends Activity {
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    WebView page = new WebView(this);
    page.getSettings().setJavaScriptEnabled(true);
    page.getSettings().setDomStorageEnabled(true);
    page.getSettings().setAllowFileAccess(false);
    page.setWebViewClient(new WebViewClient());
    page.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onConsoleMessage(ConsoleMessage message) {
        Log.i("SxSmoke",message.lineNumber()+" "+message.message());
        return true;
      }
    });
    setContentView(page);
    Log.i("SxSmoke","Android "+android.os.Build.VERSION.RELEASE+" WebView "+WebView.getCurrentWebViewPackage().versionName);
    page.loadUrl("http://127.0.0.1:38247/");
  }
}
