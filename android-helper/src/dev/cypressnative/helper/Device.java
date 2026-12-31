package dev.cypressnative.helper;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.TimeoutException;

/** Reads the screen and injects input through Android's UiAutomation. */
final class Device {
    private static final int QUIET_MS = 80;
    private static final int SWIPE_STEP_MS = 8;

    private final UiAutomation ui;
    private final Method sourceId = AccessibilityNodeInfo.class.getMethod("getSourceNodeId");

    Device() throws Exception {
        HandlerThread thread = new HandlerThread("cypress-native-ui");
        thread.start();
        // UiAutomation is public, but creating one outside instrumentation is not.
        Class<?> connectionType = Class.forName("android.app.IUiAutomationConnection");
        Object connection = Class.forName("android.app.UiAutomationConnection").getDeclaredConstructor().newInstance();
        Constructor<UiAutomation> constructor = UiAutomation.class.getDeclaredConstructor(Looper.class, connectionType);
        constructor.setAccessible(true);
        ui = constructor.newInstance(thread.getLooper(), connection);
        Method connect = UiAutomation.class.getDeclaredMethod("connect");
        connect.setAccessible(true);
        connect.invoke(ui);

        AccessibilityServiceInfo info = ui.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        ui.setServiceInfo(info);
    }

    Object run(String op, JSONObject args) throws Exception {
        switch (op) {
            case "observe": return observe(args);
            case "tap": return tap(args.getInt("x"), args.getInt("y"), args.optInt("holdMs", 0));
            case "swipe": return swipe(args);
            case "type": return type(args.getString("text"));
            case "setText": return setFocusedText(args.getString("text"));
            case "key": return key(args.getInt("code"));
            case "back": return ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
            case "home": return ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME);
            default: throw new IllegalArgumentException("Unknown op " + op);
        }
    }

    // ---- Reading the screen ----

    /** The current screen. The image is only sent when the element tree changed since `since`. */
    private JSONObject observe(JSONObject args) throws Exception {
        int idleTimeout = args.optInt("idleTimeout", 0);
        if (idleTimeout > 0) waitForIdle(idleTimeout);
        clearCache();

        JSONArray windows = new JSONArray();
        boolean keyboard = false;
        for (AccessibilityWindowInfo window : ui.getWindows()) {
            boolean isKeyboard = window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD;
            boolean isApp = window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION;
            if (!isKeyboard && !isApp) continue;
            keyboard |= isKeyboard;
            JSONObject json = new JSONObject();
            json.put("id", window.getId());
            json.put("layer", window.getLayer());
            json.put("type", isKeyboard ? "keyboard" : "app");
            json.put("active", window.isActive());
            putBounds(json, window);
            AccessibilityNodeInfo root = isApp ? window.getRoot() : null;
            if (root != null) json.put("root", serialize(root));
            windows.put(json);
        }

        JSONObject result = new JSONObject();
        String hash = Integer.toHexString(windows.toString().hashCode());
        result.put("hash", hash);
        result.put("keyboard", keyboard);
        result.put("windows", windows);
        int maxWidth = args.optInt("imageWidth", 0);
        if (maxWidth > 0 && !hash.equals(args.optString("since"))) {
            result.put("image", screenshot(maxWidth, args.optInt("quality", 70)));
        }
        return result;
    }

    private JSONObject serialize(AccessibilityNodeInfo node) throws JSONException {
        JSONObject json = new JSONObject();
        json.put("id", node.getWindowId() + "-" + sourceId(node));
        json.put("class", String.valueOf(node.getClassName()));
        json.put("package", String.valueOf(node.getPackageName()));
        if (node.getViewIdResourceName() != null) json.put("resourceId", node.getViewIdResourceName());
        if (node.getText() != null && !node.isShowingHintText()) json.put("text", node.getText().toString());
        if (node.getContentDescription() != null) json.put("label", node.getContentDescription().toString());
        if (node.getHintText() != null) json.put("hint", node.getHintText().toString());
        if (node.isCheckable()) json.put("checked", node.isChecked());
        putFlag(json, "clickable", node.isClickable());
        putFlag(json, "disabled", !node.isEnabled());
        putFlag(json, "hidden", !node.isVisibleToUser());
        putFlag(json, "focused", node.isFocused());
        putFlag(json, "selected", node.isSelected());
        putFlag(json, "scrollable", node.isScrollable());
        putFlag(json, "editable", node.isEditable());
        putFlag(json, "password", node.isPassword());
        putFlag(json, "heading", node.isHeading());
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        putBounds(json, bounds);
        if (node.getChildCount() > 0) {
            JSONArray children = new JSONArray();
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) children.put(serialize(child));
            }
            json.put("children", children);
        }
        return json;
    }

    /** Android's own id for the element. hashCode() is made from it, but repeats on screens with many elements. */
    private String sourceId(AccessibilityNodeInfo node) {
        try {
            return Long.toHexString((Long) sourceId.invoke(node));
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Could not read an element's id", e);
        }
    }

    private static void putFlag(JSONObject json, String name, boolean value) throws JSONException {
        if (value) json.put(name, true);
    }

    private static void putBounds(JSONObject json, AccessibilityWindowInfo window) throws JSONException {
        Rect bounds = new Rect();
        window.getBoundsInScreen(bounds);
        putBounds(json, bounds);
    }

    private static void putBounds(JSONObject json, Rect r) throws JSONException {
        json.put("bounds", new JSONArray().put(r.left).put(r.top).put(r.width()).put(r.height()));
    }

    private String screenshot(int maxWidth, int quality) {
        Bitmap shot = ui.takeScreenshot();
        if (shot == null) return null;
        Bitmap readable = shot.copy(Bitmap.Config.ARGB_8888, false);
        if (readable.getWidth() > maxWidth) {
            int height = Math.round(readable.getHeight() * (maxWidth / (float) readable.getWidth()));
            readable = Bitmap.createScaledBitmap(readable, maxWidth, height, true);
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        readable.compress(Bitmap.CompressFormat.JPEG, quality, bytes);
        return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    private void waitForIdle(int timeoutMs) {
        try {
            ui.waitForIdle(QUIET_MS, timeoutMs);
        } catch (TimeoutException e) {
            // Something is animating. Callers retry against what is on screen, so carry on.
        }
    }

    private void clearCache() {
        try {
            UiAutomation.class.getMethod("clearCache").invoke(ui);
        } catch (ReflectiveOperationException e) {
            // Before Android 14 the cache is kept fresh by accessibility events alone.
        }
    }

    // ---- Input ----

    private boolean tap(int x, int y, int holdMs) {
        long down = SystemClock.uptimeMillis();
        touch(MotionEvent.ACTION_DOWN, down, x, y);
        SystemClock.sleep(Math.max(holdMs, 30));
        touch(MotionEvent.ACTION_UP, down, x, y);
        return true;
    }

    private boolean swipe(JSONObject args) throws JSONException {
        float x1 = args.getInt("x1"), y1 = args.getInt("y1"), x2 = args.getInt("x2"), y2 = args.getInt("y2");
        int steps = Math.max(2, args.optInt("durationMs", 300) / SWIPE_STEP_MS);
        long down = SystemClock.uptimeMillis();
        touch(MotionEvent.ACTION_DOWN, down, x1, y1);
        for (int i = 1; i <= steps; i++) {
            SystemClock.sleep(SWIPE_STEP_MS);
            float t = i / (float) steps;
            touch(MotionEvent.ACTION_MOVE, down, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
        }
        touch(MotionEvent.ACTION_UP, down, x2, y2);
        return true;
    }

    private void touch(int action, long downTime, float x, float y) {
        MotionEvent event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        boolean delivered = ui.injectInputEvent(event, true);
        event.recycle();
        if (!delivered) throw new IllegalStateException("Android rejected the touch at " + x + "," + y);
    }

    private boolean key(int code) {
        long now = SystemClock.uptimeMillis();
        ui.injectInputEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0), true);
        ui.injectInputEvent(new KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0), true);
        return true;
    }

    /** Real key presses where the keyboard map has them; otherwise the text is appended directly. */
    private boolean type(String text) {
        KeyEvent[] events = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).getEvents(text.toCharArray());
        if (events == null) {
            AccessibilityNodeInfo field = focusedField();
            CharSequence current = field.isShowingHintText() || field.getText() == null ? "" : field.getText();
            return setText(field, current + text);
        }
        for (KeyEvent event : events) {
            KeyEvent timed = KeyEvent.changeTimeRepeat(event, SystemClock.uptimeMillis(), 0);
            if (!ui.injectInputEvent(timed, true)) throw new IllegalStateException("Android rejected a key press");
        }
        return true;
    }

    private boolean setFocusedText(String text) {
        return setText(focusedField(), text);
    }

    private AccessibilityNodeInfo focusedField() {
        clearCache();
        AccessibilityNodeInfo field = ui.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (field == null) throw new IllegalStateException("No text field has focus");
        return field;
    }

    private static boolean setText(AccessibilityNodeInfo field, String text) {
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            throw new IllegalStateException("The focused element does not accept text");
        }
        return true;
    }
}
