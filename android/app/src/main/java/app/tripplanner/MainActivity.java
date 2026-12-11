package app.tripplanner;

import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        keepWebViewBelowStatusBar();
    }

    /**
     * Android 15 draws apps edge to edge, so the WebView sits under the status bar and the page relies on
     * env(safe-area-inset-top). After a force-stop the WebView sometimes reads that inset as 0 and the header
     * draws under the clock. The status bar is handled here instead: the WebView gets a top margin equal to the
     * status bar, the strip behind it is painted the app's red, and the page sees a top inset of 0. Side and
     * bottom insets still reach the page, so the bottom navigation keeps its gesture-bar clearance.
     */
    private void keepWebViewBelowStatusBar() {
        getWindow().getDecorView().setBackgroundColor(ContextCompat.getColor(this, R.color.colorPrimary));
        View webView = getBridge().getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, insets) -> {
            int barTypes = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            int top = insets.getInsets(barTypes).top;
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            if (lp.topMargin != top) {
                lp.topMargin = top;
                v.setLayoutParams(lp);
            }
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            WindowInsetsCompat below = new WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(bars.left, 0, bars.right, bars.bottom))
                .setInsets(WindowInsetsCompat.Type.displayCutout(), Insets.of(cutout.left, 0, cutout.right, cutout.bottom))
                .build();
            return ViewCompat.onApplyWindowInsets(v, below);
        });
        ViewCompat.requestApplyInsets(webView);
    }
}
