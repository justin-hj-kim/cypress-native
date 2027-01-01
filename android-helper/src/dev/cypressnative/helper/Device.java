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
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.TimeoutException;
import java.util.function.Predicate;

/** Reads the screen and injects input through Android's UiAutomation. */
final class Device {
    private static final int QUIET_MS = 80;
    private static final int IMAGE_QUALITY = 80;
    private static final int TAP_MS = 30;
    /** Android takes two taps for one gesture when 40 to 300 ms lie between them. */
    private static final int DOUBLE_TAP_GAP_MS = 80;
    private static final int SWIPE_STEP_MS = 8;
    private static final int SWIPE_REST_MS = 60;
    /** A little more than the 8 dp a finger may wander during a tap. */
    private static final int SWIPE_START_DP = 9;

    private final UiAutomation ui;
    /** A notification that appears over the app ignores touches for its first 0.7 seconds, so until then it is disabled. */
    private static final int BANNER_MS = 800;
    private String banner;
    private long bannerSince;
    private final Fingerprint fingerprint = new Fingerprint();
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
            case "doubleTap": return doubleTap(args.getInt("x"), args.getInt("y"));
            case "swipe": return swipe(args);
            case "type": return type(args.getString("text"));
            case "cursorToEnd": return cursorToEnd();
            case "setText": return setFocusedText(args.getString("text"));
            case "key": return key(args.getInt("code"));
            case "hideKeyboard": return hideKeyboard(args.optInt("code", KeyEvent.KEYCODE_BACK));
            case "reveal": return onNode(args, node -> node.performAction(AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId()));
            case "copy": return onNode(args, Device::copy);
            case "paste": return focusedField().performAction(AccessibilityNodeInfo.ACTION_PASTE);
            case "rotate": return rotate(args.getBoolean("landscape"));
            case "back": return ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
            case "fingerprints": return fingerprint.count();
            case "addFingerprint": fingerprint.add(); return true;
            case "touchFingerprint": fingerprint.touch(args.getBoolean("match")); return true;
            case "removeLeftoverFingerprint": fingerprint.removeLeftover(); return true;
            case "removeFingerprint": fingerprint.remove(); return true;
            case "home": return ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME);
            default: throw new IllegalArgumentException("Unknown op " + op);
        }
    }

    /** Before the helper leaves. */
    void cleanUp() throws Exception {
        if (fingerprint.isAdded()) fingerprint.remove();
    }

    // ---- Reading the screen ----

    /** The current screen. The image is only sent when the element tree changed since `since`. */
    private JSONObject observe(JSONObject args) throws Exception {
        int idleTimeout = args.optInt("idleTimeout", 0);
        if (idleTimeout > 0) waitForIdle(idleTimeout);
        clearCache();

        JSONArray windows = new JSONArray();
        boolean keyboard = false;
        String shownBanner = null;
        for (AccessibilityWindowInfo window : ui.getWindows()) {
            boolean isKeyboard = window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD;
            boolean isApp = window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION;
            AccessibilityNodeInfo root = isApp ? window.getRoot() : isKeyboard ? null : systemRoot(window);
            if (!isKeyboard && !isApp && root == null) continue;
            keyboard |= isKeyboard;
            JSONObject json = new JSONObject();
            json.put("id", window.getId());
            json.put("layer", window.getLayer());
            json.put("type", isKeyboard ? "keyboard" : "app");
            putFlag(json, "focused", window.isFocused());
            putBounds(json, window);
            if (root != null) json.put("root", serialize(root));
            if (!isKeyboard && !isApp && !window.isFocused()) {
                shownBanner = idOf(root);
                if (!shownBanner.equals(banner)) bannerSince = SystemClock.uptimeMillis();
                if (SystemClock.uptimeMillis() - bannerSince < BANNER_MS) disable(json.getJSONObject("root"));
            }
            windows.put(json);
        }

        banner = shownBanner;
        JSONObject result = new JSONObject();
        String hash = Integer.toHexString(windows.toString().hashCode());
        result.put("hash", hash);
        result.put("keyboard", keyboard);
        result.put("windows", windows);
        result.put("screen", screen());
        double imageScale = args.optDouble("imageScale", 0);
        if (imageScale > 0 && !hash.equals(args.optString("since"))) {
            result.put("image", screenshot(imageScale));
        }
        return result;
    }

    /**
     * What to read of a window that belongs to Android itself: all of it when it has the focus, such as a fingerprint
     * prompt or the open notifications, and a notification that shows on top of the app. Not the bars at the edges,
     * whose clock and battery would be on every screen.
     */
    private AccessibilityNodeInfo systemRoot(AccessibilityWindowInfo window) throws Exception {
        if (window.getType() != AccessibilityWindowInfo.TYPE_SYSTEM) return null;
        if (window.isFocused()) return window.getRoot();
        Rect bounds = new Rect();
        window.getBoundsInScreen(bounds);
        if (bounds.width() >= display("logicalWidth") || bounds.height() >= display("logicalHeight")) return null;
        // Its window also holds the closed list, so take only the notification.
        return notification(window.getRoot());
    }

    /** The outermost element that can be tapped around a notification's content. Null if there is none. */
    private static AccessibilityNodeInfo notification(AccessibilityNodeInfo node) {
        if (node == null) return null;
        if ("android:id/status_bar_latest_event_content".equals(node.getViewIdResourceName())) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo found = notification(node.getChild(i));
            if (found != null) return node.isClickable() ? node : found;
        }
        return null;
    }

    private static void disable(JSONObject node) throws JSONException {
        node.put("disabled", true);
        JSONArray children = node.optJSONArray("children");
        for (int i = 0; children != null && i < children.length(); i++) disable(children.getJSONObject(i));
    }

    private JSONObject serialize(AccessibilityNodeInfo node) throws JSONException {
        JSONObject json = new JSONObject();
        json.put("id", idOf(node));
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
        if (node.isScrollable()) json.put("swipes", swipes(node));
        if (node.getDrawingOrder() != 0) json.put("layer", node.getDrawingOrder());
        // A plain text that the app added something to also says that it is editable.
        boolean isPlainText = "android.widget.TextView".contentEquals(String.valueOf(node.getClassName())) && !node.isFocusable();
        putFlag(json, "editable", node.isEditable() && !isPlainText);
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
    private String idOf(AccessibilityNodeInfo node) {
        try {
            return node.getWindowId() + "-" + Long.toHexString((Long) sourceId.invoke(node));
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

    /** Android counts quarter turns from how the device is built: upright for phones, sideways for many tablets. */
    private boolean rotate(boolean landscape) throws Exception {
        int turns = display("rotation");
        boolean isLandscape = display("logicalWidth") > display("logicalHeight");
        return ui.setRotation(isLandscape == landscape ? turns : turns ^ 1);
    }

    /** Width, height, density and quarter turns as they are now, so rotating the device is picked up. */
    private JSONArray screen() throws Exception {
        return new JSONArray().put(display("logicalWidth")).put(display("logicalHeight")).put(display("logicalDensityDpi"))
                .put(display("rotation"));
    }

    private int display(String field) throws Exception {
        Class<?> type = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object info = type.getMethod("getDisplayInfo", int.class).invoke(type.getMethod("getInstance").invoke(null), 0);
        return info.getClass().getField(field).getInt(info);
    }

    /** `imageScale` is in pixels per dp. Never larger than the screen itself. */
    private String screenshot(double imageScale) throws Exception {
        Bitmap shot = ui.takeScreenshot();
        if (shot == null) return null;
        Bitmap readable = shot.copy(Bitmap.Config.ARGB_8888, false);
        double scale = imageScale * 160 / display("logicalDensityDpi");
        if (scale < 1) {
            readable = Bitmap.createScaledBitmap(readable, (int) Math.round(readable.getWidth() * scale),
                    (int) Math.round(readable.getHeight() * scale), true);
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        readable.compress(Bitmap.CompressFormat.JPEG, IMAGE_QUALITY, bytes);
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
        SystemClock.sleep(Math.max(holdMs, TAP_MS));
        touch(MotionEvent.ACTION_UP, down, x, y);
        return true;
    }

    private boolean doubleTap(int x, int y) {
        long down = SystemClock.uptimeMillis();
        // Waiting for the app to handle the first tap could take longer than the two may be apart.
        touch(MotionEvent.ACTION_DOWN, down, x, y, false);
        SystemClock.sleep(TAP_MS);
        touch(MotionEvent.ACTION_UP, down, x, y, false);
        SystemClock.sleep(DOUBLE_TAP_GAP_MS);
        return tap(x, y, 0);
    }

    /**
     * Moves a finger in a straight line, slowing down towards the end. A finger that lifts at speed makes the content
     * fly on by a distance nobody can predict; one that has slowed down leaves it where it was let go.
     */
    private boolean swipe(JSONObject args) throws Exception {
        float x1 = args.getInt("x1"), y1 = args.getInt("y1"), x2 = args.getInt("x2"), y2 = args.getInt("y2");
        int duration = Math.max(1, args.optInt("durationMs", 300));
        long down = SystemClock.uptimeMillis();
        touch(MotionEvent.ACTION_DOWN, down, x1, y1);
        // Apps ignore the first few pixels, in case it is a tap. Whatever the finger covers before they decide is lost,
        // so go just past that point and let the app catch up.
        float slop = SWIPE_START_DP * screen().getInt(2) / 160f, length = (float) Math.hypot(x2 - x1, y2 - y1);
        if (length > 2 * slop) {
            x1 += (x2 - x1) * slop / length;
            y1 += (y2 - y1) * slop / length;
            for (int i = 0; i < 2; i++) {
                SystemClock.sleep(SWIPE_STEP_MS);
                touch(MotionEvent.ACTION_MOVE, down, x1, y1);
            }
        }
        long start = SystemClock.uptimeMillis();
        for (long passed = 0; passed < duration + SWIPE_REST_MS; passed = SystemClock.uptimeMillis() - start) {
            SystemClock.sleep(SWIPE_STEP_MS);
            double left = 1 - Math.min(1, (SystemClock.uptimeMillis() - start) / (double) duration);
            float t = (float) (1 - Math.pow(left, 3));
            // Waiting for the app to handle each move would make the swipe two to three times slower than asked.
            touch(MotionEvent.ACTION_MOVE, down, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, false);
        }
        touch(MotionEvent.ACTION_UP, down, x2, y2);
        return true;
    }

    private void touch(int action, long downTime, float x, float y) {
        touch(action, downTime, x, y, true);
    }

    private void touch(int action, long downTime, float x, float y, boolean waitForApp) {
        // Has to say that it is a finger. Some lists, such as the one in Android's file picker, ignore anything else.
        MotionEvent.PointerProperties finger = new MotionEvent.PointerProperties();
        finger.id = 0;
        finger.toolType = MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
        at.x = x;
        at.y = y;
        at.pressure = action == MotionEvent.ACTION_UP ? 0 : 1;
        at.size = 1;
        MotionEvent event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, 1,
                new MotionEvent.PointerProperties[] {finger}, new MotionEvent.PointerCoords[] {at},
                0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
        boolean delivered = ui.injectInputEvent(event, waitForApp);
        event.recycle();
        if (!delivered) throw new IllegalStateException("Android rejected the touch at " + x + "," + y);
    }

    private boolean key(int code) {
        long now = SystemClock.uptimeMillis();
        ui.injectInputEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0), true);
        ui.injectInputEvent(new KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0), true);
        return true;
    }

    /**
     * Back closes the keyboard and nothing else, but only while the keyboard is showing. Otherwise it leaves the
     * screen, so check right before pressing it. Escape is no alternative: it reaches the app, and web content
     * takes it as "go back". A test can still ask for it, for apps that handle Back themselves.
     */
    private boolean hideKeyboard(int code) {
        for (AccessibilityWindowInfo window : ui.getWindows()) {
            if (window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
                if (code == KeyEvent.KEYCODE_BACK) return ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
                return code == KeyEvent.KEYCODE_ENTER && tapActionKey(window.getRoot()) || key(code);
            }
        }
        return false;
    }

    /**
     * Taps Done, Next or Search on the on-screen keyboard. The Enter key of a real keyboard submits too, but leaves the
     * keyboard open. False for keyboards that do not name their keys as Google's does.
     */
    private boolean tapActionKey(AccessibilityNodeInfo node) {
        if (node == null) return false;
        String id = node.getViewIdResourceName();
        if (id != null && id.endsWith("key_pos_ime_action")) {
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            return !bounds.isEmpty() && tap(bounds.centerX(), bounds.centerY(), 0);
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            if (tapActionKey(node.getChild(i))) return true;
        }
        return false;
    }

    /** Copies all of an element's text the way the app's own copy menu does. False if the app does not allow it. */
    private static boolean copy(AccessibilityNodeInfo node) {
        int length = node.getText() == null ? 0 : node.getText().length();
        boolean copied = length > 0 && select(node, 0, length)
                && node.performAction(AccessibilityNodeInfo.ACTION_COPY);
        select(node, length, length);
        return copied;
    }

    /** False if the element is gone. */
    private boolean onNode(JSONObject args, Predicate<AccessibilityNodeInfo> action) throws JSONException {
        String id = args.getString("node");
        clearCache();
        for (AccessibilityWindowInfo window : ui.getWindows()) {
            AccessibilityNodeInfo root = window.getRoot();
            AccessibilityNodeInfo node = root == null ? null : find(root, id);
            if (node != null) return action.test(node);
        }
        return false;
    }

    /** The ways a finger can still move an element: "up" shows what is further down. */
    private static JSONArray swipes(AccessibilityNodeInfo node) {
        JSONArray swipes = new JSONArray();
        List<AccessibilityAction> actions = node.getActionList();
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_DOWN)) swipes.put("up");
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_UP)) swipes.put("down");
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_RIGHT)) swipes.put("left");
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_LEFT)) swipes.put("right");
        if (swipes.length() > 0) return swipes;
        // Some lists only know forward and backward. Their rows show which way that is.
        boolean sideways = String.valueOf(node.getClassName()).matches(".*(Horizontal|Pager).*") || isRow(node);
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_FORWARD)) swipes.put(sideways ? "left" : "up");
        if (actions.contains(AccessibilityAction.ACTION_SCROLL_BACKWARD)) swipes.put(sideways ? "right" : "down");
        return swipes;
    }

    /** True if the children are next to each other rather than below each other. */
    private static boolean isRow(AccessibilityNodeInfo node) {
        AccessibilityNodeInfo first = node.getChildCount() < 2 ? null : node.getChild(0);
        AccessibilityNodeInfo second = first == null ? null : node.getChild(1);
        if (second == null) return false;
        Rect a = new Rect(), b = new Rect();
        first.getBoundsInScreen(a);
        second.getBoundsInScreen(b);
        return a.top == b.top && a.left != b.left && a.width() > 0
                && !String.valueOf(node.getClassName()).contains("Grid");
    }

    private static boolean select(AccessibilityNodeInfo node, int start, int end) {
        Bundle args = new Bundle();
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, start);
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end);
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args);
    }

    private AccessibilityNodeInfo find(AccessibilityNodeInfo node, String id) {
        if (idOf(node).equals(id)) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            AccessibilityNodeInfo found = child == null ? null : find(child, id);
            if (found != null) return found;
        }
        return null;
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

    private boolean cursorToEnd() {
        AccessibilityNodeInfo field = focusedField();
        if (field.isShowingHintText() || field.getText() == null) return true;
        Bundle args = new Bundle();
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, field.getText().length());
        args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, field.getText().length());
        return field.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args);
    }

    private boolean setFocusedText(String text) {
        return setText(focusedField(), text);
    }

    private AccessibilityNodeInfo focusedField() {
        clearCache();
        // A web page keeps saying its field has focus after the user moved to one outside it, and findFocus() believes it.
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        AccessibilityNodeInfo field = root == null ? null : focusedFieldIn(root, false);
        if (field == null) field = ui.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        // For web content this can be the web view itself, which holds the field that has focus.
        if (field != null && !field.isEditable()) field = focusedFieldIn(field, true);
        if (field == null) throw new IllegalStateException("No text field has focus");
        return field;
    }

    private static AccessibilityNodeInfo focusedFieldIn(AccessibilityNodeInfo node, boolean inWebPages) {
        if (!inWebPages && "android.webkit.WebView".contentEquals(String.valueOf(node.getClassName()))) return null;
        if (node.isEditable() && node.isFocused()) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            AccessibilityNodeInfo found = child == null ? null : focusedFieldIn(child, inWebPages);
            if (found != null) return found;
        }
        return null;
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
