package dev.cypressnative.helper;

import android.content.Context;
import android.os.IBinder;
import android.os.Looper;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * A simulated fingerprint, through the interface that Android uses to test its own fingerprint code. It needs no PIN and
 * no sensor to touch, so it also works on a real device. Cleaning up removes every fingerprint that Android knows of,
 * real ones too. Never use it on a device that has any.
 */
final class Fingerprint {
    /** Holds the id of the simulated fingerprint for as long as there is one. */
    private static final File MARKER = new File("/data/local/tmp/cypress-native-fingerprint");
    private static final int SENSOR = 0;
    private static final int USER = 0;
    /** Android adds the finger and removes it a moment after it was told to. */
    private static final int CHANGE_MS = 3_000;
    private static final int NOTICE_MS = 1_500;
    private static final Pattern NOTICE = Pattern.compile("\\d+\\|android\\|\\d+\\|Fingerprint.*");

    private Object manager;
    private Object session;

    /** How many fingerprints the device has, real or simulated. */
    int count() throws Exception {
        return ids().size();
    }

    private List<String> ids() throws Exception {
        List<String> ids = new ArrayList<>();
        for (Object finger : (List<?>) call(manager(), "getEnrolledFingerprints", USER)) ids.add(String.valueOf(call(finger, "getBiometricId")));
        return ids;
    }

    /** Removes the fingerprint of a helper that was killed, unless someone has added a real one since. */
    void removeLeftover() throws Exception {
        if (!MARKER.exists()) return;
        String id = new String(Files.readAllBytes(MARKER.toPath()), StandardCharsets.UTF_8);
        if (ids().equals(Collections.singletonList(id))) remove();
        MARKER.delete();
    }

    void add() throws Exception {
        open();
        call(session, "startEnroll", USER);
        long deadline = System.currentTimeMillis() + CHANGE_MS;
        // It only counts once Android has started to add one, and says nothing if it is told too early.
        while (count() == 0) {
            if (System.currentTimeMillis() > deadline) {
                remove();
                throw new IllegalStateException("Android did not add the fingerprint");
            }
            Thread.sleep(100);
            call(session, "finishEnroll", USER);
        }
        Files.write(MARKER.toPath(), ids().get(0).getBytes(StandardCharsets.UTF_8));
    }

    void touch(boolean isMatch) throws Exception {
        call(session, isMatch ? "acceptAuthentication" : "rejectAuthentication", USER);
    }

    void remove() throws Exception {
        open(); // A helper that was killed leaves a fingerprint, but no session.
        call(session, "cleanupInternalState", USER);
        long deadline = System.currentTimeMillis() + CHANGE_MS;
        while (count() > 0 && System.currentTimeMillis() < deadline) Thread.sleep(50);
        call(session, "close");
        session = null;
        MARKER.delete();
        dismissNotice();
    }

    /**
     * Android takes the finger for a real one that got lost, and shows a notification that asks to add it again. That
     * would slide over the app in the next test and catch its taps. Dismisses only that one, as a swipe would.
     */
    private static void dismissNotice() throws Exception {
        long deadline = System.currentTimeMillis() + NOTICE_MS;
        while (System.currentTimeMillis() < deadline) {
            Process list = Runtime.getRuntime().exec(new String[] {"cmd", "notification", "list"});
            boolean isGone = false;
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(list.getInputStream()))) {
                for (String key; (key = lines.readLine()) != null; ) {
                    if (!NOTICE.matcher(key).matches()) continue;
                    dismiss(key);
                    isGone = true;
                }
            }
            if (isGone) return;
            Thread.sleep(50);
        }
    }

    private static void dismiss(String key) throws Exception {
        Object binder = Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, "statusbar");
        Object bar = Class.forName("com.android.internal.statusbar.IStatusBarService$Stub").getMethod("asInterface", IBinder.class).invoke(null, binder);
        Object visibility = Class.forName("com.android.internal.statusbar.NotificationVisibility")
                .getMethod("obtain", String.class, int.class, int.class, boolean.class).invoke(null, key, 0, 1, true);
        for (Method method : bar.getClass().getMethods()) {
            // The package, user and key, where it was dismissed (3: in the list), and how the person felt about it (1: neutral).
            // Newer versions of Android also ask whether it was part of a bundle.
            if (!method.getName().equals("onNotificationClear")) continue;
            Object[] arguments = {"android", USER, key, 3, 1, visibility, false};
            method.invoke(bar, Arrays.copyOf(arguments, method.getParameterCount()));
        }
    }

    boolean isAdded() { return session != null; }

    private void open() throws Exception {
        if (session == null) session = call(manager(), "createTestSession", SENSOR);
    }

    private Object manager() throws Exception {
        if (manager != null) return manager;
        if (Looper.myLooper() == null) Looper.prepare();
        Class<?> threadType = Class.forName("android.app.ActivityThread");
        Object thread = threadType.getMethod("systemMain").invoke(null);
        Context system = (Context) threadType.getMethod("getSystemContext").invoke(thread);
        // Android allows this to adb, whose package this is.
        Context shell = system.createPackageContext("com.android.shell", Context.CONTEXT_IGNORE_SECURITY);
        manager = shell.getSystemService("fingerprint");
        if (manager == null) throw new IllegalStateException("this device has no fingerprint sensor");
        return manager;
    }

    private static Object call(Object target, String name, Object... arguments) throws Exception {
        Class<?>[] types = new Class<?>[arguments.length];
        for (int i = 0; i < types.length; i++) types[i] = arguments[i].getClass() == Integer.class ? int.class : arguments[i].getClass();
        try {
            return target.getClass().getMethod(name, types).invoke(target, arguments);
        } catch (NoSuchMethodException e) {
            throw new IllegalStateException("simulating a fingerprint needs Android 12 or newer");
        } catch (InvocationTargetException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : e;
        }
    }
}
