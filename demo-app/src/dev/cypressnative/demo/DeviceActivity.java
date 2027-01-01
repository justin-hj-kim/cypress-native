package dev.cypressnative.demo;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.location.Location;
import android.location.LocationManager;
import android.media.Image;
import android.media.ImageReader;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.ConnectivityManager;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.net.Network;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import java.util.Locale;

/**
 * Screens that use the device itself. Opened with cypress-native-demo:// and one of:
 * location (where the device is, from each source that apps read it from),
 * files (picks a photo or a document, and shows its name and size),
 * camera (what the back camera sees, with the colors of the picture in it. Add ?wide for 16:9),
 * network (what Android says, each change of it, and whether the computer's port in ?port can be reached),
 * language (a translated text, and what the code and a web page take for the language),
 * fingerprint (asks for one, with and without a key that only the sensor can unlock, now or at every start),
 * notifications (sends a loud and a quiet one, and shows which was tapped).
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
        switch (getIntent().getData().getHost()) {
            case "location": location(); break;
            case "camera": camera(); break;
            case "network": network(); break;
            case "language": language(); break;
            case "fingerprint": fingerprint(); break;
            case "notifications": notifications(); break;
            default: files();
        }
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

    // ---- Network and language ----

    private void network() {
        TextView history = text(R.id.network);
        history.setText("Android:");
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { add("online"); }
            @Override public void onLost(Network network) { add("offline"); }
            private void add(String what) { runOnUiThread(() -> history.append(" " + what)); }
        });
        status = text(R.id.status);
        Button load = new Button(this);
        load.setText("Load");
        load.setAllCaps(false);
        int port = Integer.parseInt(getIntent().getData().getQueryParameter("port"));
        load.setOnClickListener(view -> {
            status.setText("Loading");
            new Thread(() -> {
                String result = "Loaded";
                try (Socket socket = new Socket()) {
                    socket.connect(new InetSocketAddress("10.0.2.2", port), 3000);
                } catch (IOException e) { result = "No connection"; }
                String text = result;
                runOnUiThread(() -> status.setText(text));
            }).start();
        });
        column.addView(load);
        web("navigator.onLine ? 'web: online' : 'web: offline'", "onoffline = ononline = show");
    }

    private void language() {
        text(R.id.status).setText(R.string.greeting);
        text(R.id.network).setText("code: " + Locale.getDefault().toLanguageTag());
        web("'web: ' + navigator.language", "");
    }

    private void web(String text, String more) {
        WebView web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.loadDataWithBaseURL("https://demo.invalid/", "<p id=web></p><script>const show = () => document.getElementById('web').textContent = "
                + text + "; show(); " + more + "</script>", "text/html", "utf-8", null);
        column.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    // ---- Fingerprint ----

    private void fingerprint() {
        int can = getSystemService(BiometricManager.class).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        text(R.id.network).setText(can == BiometricManager.BIOMETRIC_SUCCESS ? "Fingerprint: ready"
                : can == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ? "Fingerprint: none added" : "Fingerprint: not possible (" + can + ")");
        status = text(R.id.status);
        status.setText("Locked");
        Button plain = unlock("Unlock", false);
        unlock("Unlock the key", true);
        Button lock = new Button(this);
        lock.setText("Ask at every start");
        lock.setAllCaps(false);
        lock.setOnClickListener(view -> {
            getSharedPreferences("lock", MODE_PRIVATE).edit().putBoolean("locked", true).commit();
            status.setText("Will ask");
        });
        column.addView(lock);
        if (getIntent().getData().getQueryParameter("ask") != null) plain.post(plain::performClick);
    }

    /** True if the app was told to ask for a fingerprint whenever it starts. */
    static boolean askIfLocked(Activity activity) {
        if (!activity.getSharedPreferences("lock", MODE_PRIVATE).getBoolean("locked", false)) return false;
        activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("cypress-native-demo://fingerprint?ask=1")));
        activity.finish();
        return true;
    }

    /** With a key, the device itself has to confirm the fingerprint, as in banking apps. Without, the app is only told. */
    private Button unlock(String name, boolean withKey) {
        Button button = new Button(this);
        button.setText(name);
        button.setAllCaps(false);
        button.setOnClickListener(view -> {
            try {
                Cipher cipher = withKey ? lockedCipher() : null;
                BiometricPrompt prompt = new BiometricPrompt.Builder(this).setTitle("Unlock the demo").setNegativeButton("Use password", getMainExecutor(),
                        (dialog, which) -> status.setText("Asked for the password")).build();
                BiometricPrompt.AuthenticationCallback callback = new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        try {
                            if (withKey) result.getCryptoObject().getCipher().doFinal("secret".getBytes());
                            status.setText(withKey ? "Key unlocked" : "Unlocked");
                        } catch (Exception e) { status.setText("The key stays locked: " + e.getMessage()); }
                    }
                    @Override public void onAuthenticationFailed() { status.setText("Not recognized"); }
                    @Override public void onAuthenticationError(int code, CharSequence text) { status.setText("Error " + code + ": " + text); }
                };
                if (withKey) prompt.authenticate(new BiometricPrompt.CryptoObject(cipher), new CancellationSignal(), getMainExecutor(), callback);
                else prompt.authenticate(new CancellationSignal(), getMainExecutor(), callback);
            } catch (Exception e) { status.setText("No key: " + e.getMessage()); }
        });
        column.addView(button);
        return button;
    }

    private static Cipher lockedCipher() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder("demo", KeyProperties.PURPOSE_ENCRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setUserAuthenticationRequired(true).build());
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey());
        return cipher;
    }

    // ---- Notifications ----

    /** Opened from a notification, the link has ?opened=<what was tapped>. */
    private void notifications() {
        status = text(R.id.status);
        String opened = getIntent().getData().getQueryParameter("opened");
        status.setText(opened == null ? "Nothing opened" : "Opened " + opened);
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("loud", "Messages", NotificationManager.IMPORTANCE_HIGH));
        manager.createNotificationChannel(new NotificationChannel("quiet", "News", NotificationManager.IMPORTANCE_LOW));
        for (String channel : new String[] {"loud", "quiet"}) {
            Button button = new Button(this);
            button.setText("loud".equals(channel) ? "Message" : "News");
            button.setAllCaps(false);
            button.setOnClickListener(view -> view.postDelayed(() -> manager.notify(channel.hashCode(), new Notification.Builder(this, channel)
                    .setSmallIcon(android.R.drawable.ic_dialog_email).setContentTitle("loud".equals(channel) ? "Ada" : "Daily news")
                    .setContentText("loud".equals(channel) ? "Are you coming?" : "Ten new articles").setAutoCancel(true)
                    .setContentIntent(link(channel)).addAction(new Notification.Action.Builder(null, "Details", link(channel + "-details")).build())
                    .build()), 500));
            column.addView(button);
        }
    }

    private PendingIntent link(String opened) {
        return PendingIntent.getActivity(this, opened.hashCode(), new Intent(Intent.ACTION_VIEW,
                Uri.parse("cypress-native-demo://notifications?opened=" + opened), this, DeviceActivity.class), PendingIntent.FLAG_IMMUTABLE);
    }

    // ---- Camera ----

    private CameraDevice camera;
    private ImageReader frames;
    private HandlerThread worker;

    private void camera() {
        status = text(R.id.status);
        status.setText("No picture yet");
        ImageView view = new ImageView(this);
        column.addView(view, new LinearLayout.LayoutParams(-1, 0, 1));
        boolean isWide = "wide".equals(getIntent().getData().getQuery());
        frames = ImageReader.newInstance(isWide ? 1280 : 640, isWide ? 720 : 480, ImageFormat.YUV_420_888, 2);
        Handler handler = new Handler(Looper.getMainLooper());
        worker = new HandlerThread("frames");
        worker.start();
        try {
            CameraManager manager = getSystemService(CameraManager.class);
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics about = manager.getCameraCharacteristics(id);
                if (about.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) continue;
                int sensor = about.get(CameraCharacteristics.SENSOR_ORIENTATION);
                frames.setOnImageAvailableListener(reader -> {
                    try (Image frame = reader.acquireLatestImage()) {
                        if (frame == null) return;
                        Bitmap seen = upright(frame, sensor - 90 * getDisplay().getRotation());
                        String colors = colors(seen);
                        runOnUiThread(() -> {
                            view.setImageBitmap(seen);
                            if (!colors.contentEquals(status.getText())) status.setText(colors);
                        });
                    }
                }, new Handler(worker.getLooper()));
                manager.openCamera(id, new CameraDevice.StateCallback() {
                    @Override public void onOpened(CameraDevice device) { camera = device; film(handler); }
                    @Override public void onDisconnected(CameraDevice device) { device.close(); }
                    @Override public void onError(CameraDevice device, int error) { status.setText("Camera error " + error); device.close(); }
                }, handler);
                return;
            }
            status.setText("No back camera");
        } catch (CameraAccessException | SecurityException e) {
            status.setText("No access to the camera");
        }
    }

    private void film(Handler handler) {
        try {
            CaptureRequest.Builder request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(frames.getSurface());
            camera.createCaptureSession(List.of(frames.getSurface()), new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession session) {
                    try {
                        session.setRepeatingRequest(request.build(), null, handler);
                    } catch (CameraAccessException | IllegalStateException e) { status.setText("Camera stopped"); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession session) { status.setText("Camera refused"); }
            }, handler);
        } catch (CameraAccessException e) { status.setText("Camera stopped"); }
    }

    /** Every 8th pixel is enough to tell what is there. */
    private static Bitmap upright(Image frame, int degrees) {
        int width = frame.getWidth() / 8, height = frame.getHeight() / 8;
        Image.Plane[] planes = frame.getPlanes();
        Bitmap small = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
            int light = at(planes[0], x * 8, y * 8), u = at(planes[1], x * 4, y * 4) - 128, v = at(planes[2], x * 4, y * 4) - 128;
            small.setPixel(x, y, Color.rgb(limit(light + 1.402 * v), limit(light - 0.344 * u - 0.714 * v), limit(light + 1.772 * u)));
        }
        Matrix turn = new Matrix();
        turn.postRotate(degrees);
        return Bitmap.createBitmap(small, 0, 0, width, height, turn, false);
    }

    private static int at(Image.Plane plane, int x, int y) {
        return plane.getBuffer().get(y * plane.getRowStride() + x * plane.getPixelStride()) & 255;
    }

    private static int limit(double value) { return (int) Math.max(0, Math.min(255, value)); }

    /** The middles of the red, green and blue parts span a box. Says what is in its corners, in reading order. */
    private static String colors(Bitmap seen) {
        int left = seen.getWidth(), top = seen.getHeight(), right = 0, bottom = 0;
        for (String color : new String[] { "red", "green", "blue" }) {
            int count = 0, sumX = 0, sumY = 0;
            for (int y = 0; y < seen.getHeight(); y++) for (int x = 0; x < seen.getWidth(); x++) {
                if (!name(seen.getPixel(x, y)).equals(color)) continue;
                count++;
                sumX += x;
                sumY += y;
            }
            if (count < 10) return "Sees no " + color;
            left = Math.min(left, sumX / count);
            right = Math.max(right, sumX / count);
            top = Math.min(top, sumY / count);
            bottom = Math.max(bottom, sumY / count);
        }
        return "Sees " + name(seen.getPixel(left, top)) + ", " + name(seen.getPixel(right, top)) + ", "
                + name(seen.getPixel(left, bottom)) + ", " + name(seen.getPixel(right, bottom));
    }

    private static String name(int color) {
        int red = Color.red(color), green = Color.green(color), blue = Color.blue(color);
        if (Math.min(red, Math.min(green, blue)) > 160) return "white";
        if (red > 2 * Math.max(green, blue)) return "red";
        if (green > 2 * Math.max(red, blue)) return "green";
        return blue > 2 * Math.max(red, green) ? "blue" : "something else";
    }

    @Override protected void onDestroy() {
        if (camera != null) camera.close();
        if (worker != null) worker.quitSafely();
        super.onDestroy();
    }

    private TextView text(int id) {
        TextView view = new TextView(this);
        view.setId(id);
        column.addView((View) view);
        return view;
    }
}
