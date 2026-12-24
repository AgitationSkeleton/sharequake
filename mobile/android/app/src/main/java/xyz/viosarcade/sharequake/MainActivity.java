package xyz.viosarcade.sharequake;

import android.os.Bundle;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

// The game on the whole screen: status and navigation bars hidden, back for a
// moment with a swipe from the edge; landscape either way up
// (AndroidManifest.xml); the screen stays on while the app is open.
//
// Gamepads (Bluetooth or USB) reach the page's Gamepad API through the WebView: Chromium reads
// their key and joystick events in the WebView's own dispatchKeyEvent / dispatchGenericMotionEvent
// (and keeps them, so B is never taken for Back while the page polls the pads). Android delivers
// those events only to the focused view, and the WebView has no focus until the screen is touched:
// so it takes focus at the start and whenever a pad is used. Nothing here keeps a pad event for
// itself. A keyboard and a mouse go to the WebView the usual way (configChanges lists keyboard and
// navigation, so plugging them in does not restart the app).
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OrientationPlugin.class);       // (touch splitscreen's portrait: OrientationPlugin.java)
        registerPlugin(LinkPlugin.class);              // (LAN and Bluetooth play: LinkPlugin.java, docs/LINK.md)
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();
        focusWebView();
    }

    @Override
    public void onResume() {
        super.onResume();
        focusWebView();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (fromGamepad(event.getSource())) focusWebView();
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (fromGamepad(event.getSource())) focusWebView();
        return super.dispatchGenericMotionEvent(event);
    }

    private static boolean fromGamepad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
            || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK
            || (source & InputDevice.SOURCE_DPAD) == InputDevice.SOURCE_DPAD;
    }

    private void focusWebView() {
        WebView w = bridge != null ? bridge.getWebView() : null;
        if (w == null || w.hasFocus()) return;
        w.setFocusable(true);
        w.setFocusableInTouchMode(true);
        w.requestFocus();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) { immersive(); focusWebView(); }
    }

    private void immersive() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
