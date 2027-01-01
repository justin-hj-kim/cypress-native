package dev.cypressnative.demo;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.location.Location;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Locale;

/**
 * Screens that use the device itself. Opened with cypress-native-demo:// and one of:
 * location (where the device is, from each source that apps read it from),
 * files (picks a photo or a document, and shows its name and size).
 */
public class DeviceActivity extends Activity {
    private LinearLayout column;
    private TextView status;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setFitsSystemWindows(true);
        setContentView(column);
        if (getIntent().getData().getHost().equals("location")) location(); else files();
    }

    private void location() {
        LocationManager manager = getSystemService(LocationManager.class);
        listen(manager, LocationManager.GPS_PROVIDER, text(R.id.gps));
        listen(manager, LocationManager.FUSED_PROVIDER, text(R.id.fused));
        listen(manager, LocationManager.NETWORK_PROVIDER, text(R.id.network));
        WebView web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
            }
        });
        web.loadDataWithBaseURL("https://demo.invalid/", "<p id=web>web: waiting</p><script>navigator.geolocation.watchPosition("
                + "p => document.getElementById('web').textContent = 'web: ' + p.coords.latitude.toFixed(4) + ', ' + p.coords.longitude.toFixed(4),"
                + "e => document.getElementById('web').textContent = 'web: ' + e.message)</script>", "text/html", "utf-8", null);
        column.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    private void listen(LocationManager manager, String provider, TextView view) {
        view.setText(provider + ": waiting");
        try {
            manager.requestLocationUpdates(provider, 1000, 0, place -> view.setText(describe(provider, place)));
        } catch (IllegalArgumentException | SecurityException e) {
            view.setText(provider + ": " + (e instanceof SecurityException ? "not allowed" : "not on this device"));
        }
    }

    private static String describe(String provider, Location place) {
        return String.format(Locale.US, "%s: %.4f, %.4f", provider, place.getLatitude(), place.getLongitude());
    }

    private void files() {
        status = text(R.id.status);
        status.setText("Nothing chosen");
        button("Choose photo", new Intent(MediaStore.ACTION_PICK_IMAGES));
        button("Choose document", new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE));
    }

    private void button(String name, Intent intent) {
        Button button = new Button(this);
        button.setText(name);
        button.setAllCaps(false);
        button.setOnClickListener(view -> startActivityForResult(intent, 1));
        column.addView(button);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (result != RESULT_OK) { status.setText("Cancelled"); return; }
        Uri file = data.getData();
        try (Cursor cursor = getContentResolver().query(file, null, null, null, null)) {
            cursor.moveToFirst();
            status.setText("Chose " + cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) + ", "
                    + cursor.getLong(cursor.getColumnIndexOrThrow(OpenableColumns.SIZE)) + " bytes, "
                    + getContentResolver().getType(file));
        }
    }

    private TextView text(int id) {
        TextView view = new TextView(this);
        view.setId(id);
        column.addView((View) view);
        return view;
    }
}
