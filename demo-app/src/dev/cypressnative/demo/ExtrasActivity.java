package dev.cypressnative.demo;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;

/**
 * More screens that are hard to test. Opened with cypress-native-demo:// and one of:
 * web (a web page with fixed bars), panes (two lists next to each other, as on tablets),
 * floating (a button on top of a list, a photo to double-tap, and a field whose keyboard closes on Enter),
 * slow (text fields that take ?ms= to react to a tap, and count the taps they get).
 */
public class ExtrasActivity extends Activity {
    private TextView status;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        status = new TextView(this);
        status.setId(R.id.status);
        status.setText("Nothing tapped");
        String screen = getIntent().getData().getHost();
        View content = screen.equals("web") ? web() : screen.equals("panes") ? panes()
                : screen.equals("slow") ? slow() : floating();
        content.setFitsSystemWindows(true);
        setContentView(content);
    }

    private View web() {
        WebView web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.loadUrl("file:///android_asset/shop.html" + (getIntent().getData().getQuery() == null ? "" : "?inner"));
        return web;
    }

    private View panes() {
        LinearLayout row = new LinearLayout(this);
        row.addView(list(R.id.folders, "Folder", 40), new LinearLayout.LayoutParams(0, -1, 1));
        row.addView(list(R.id.messages, "Message", 40), new LinearLayout.LayoutParams(0, -1, 2));
        return column(status, row);
    }

    private View floating() {
        EditText search = new EditText(this);
        search.setId(R.id.search);
        search.setHint("Search");
        search.setSingleLine();
        search.setImeOptions(EditorInfo.IME_ACTION_DONE);

        TextView photo = new TextView(this);
        photo.setId(R.id.photo);
        photo.setText("Photo");
        photo.setGravity(Gravity.CENTER);
        photo.setBackgroundColor(0xffdddddd);
        GestureDetector gestures = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent event) { return true; }
            @Override public boolean onSingleTapConfirmed(MotionEvent event) { status.setText("Opened photo"); return true; }
            @Override public boolean onDoubleTap(MotionEvent event) { status.setText("Liked photo"); return true; }
        });
        photo.setOnTouchListener((view, event) -> gestures.onTouchEvent(event));
        photo.setMinHeight(dp(120));

        FrameLayout stack = new FrameLayout(this);
        stack.addView(list(R.id.messages, "Message", 40));
        ImageButton add = new ImageButton(this);
        add.setId(R.id.add);
        add.setContentDescription("New message");
        add.setImageResource(android.R.drawable.ic_input_add);
        add.setElevation(dp(6));
        add.setOnClickListener(view -> status.setText("Tapped New message"));
        FrameLayout.LayoutParams corner = new FrameLayout.LayoutParams(dp(160), dp(96), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        corner.bottomMargin = dp(16);
        stack.addView(add, corner);
        return column(status, search, photo, stack);
    }

    private View slow() {
        int ms = Integer.parseInt(getIntent().getData().getQueryParameter("ms"));
        FrameLayout stack = new FrameLayout(this);

        // The whole app stands still, as on a busy device.
        EditText frozen = slowField(R.id.frozen, "Frozen");
        frozen.setOnFocusChangeListener((view, hasFocus) -> { if (hasFocus) SystemClock.sleep(ms); });

        // The app runs on, but gives the field focus late.
        EditText late = slowField(R.id.late, "Late");
        late.setFocusable(false);
        late.setOnClickListener(view -> view.postDelayed(() -> {
            view.setFocusableInTouchMode(true);
            view.requestFocus();
            getSystemService(InputMethodManager.class).showSoftInput(view, 0);
        }, ms));

        // Looks like a field, but opens a search screen that has the real one.
        int[] opened = {0};
        EditText opener = slowField(R.id.opener, "Opener");
        opener.setFocusable(false);
        opener.setOnClickListener(view -> view.postDelayed(() -> {
            opened[0]++;
            EditText search = new EditText(this);
            search.setId(R.id.search);
            search.setHint("Search");
            TextView count = new TextView(this);
            count.setId(R.id.opened);
            count.setText("Opened " + opened[0]);
            View page = column(count, search, new View(this));
            page.setBackgroundColor(0xffffffff);
            page.setClickable(true);
            stack.addView(page);
        }, ms));
        stack.addView(column(frozen, late, opener, new View(this)));
        return column(status, stack);
    }

    private EditText slowField(int id, String name) {
        EditText field = new EditText(this);
        field.setId(id);
        field.setHint(name);
        int[] taps = {0};
        field.setOnTouchListener((view, event) -> {
            if (event.getAction() == MotionEvent.ACTION_DOWN) status.setText(name + " taps: " + ++taps[0]);
            return false;
        });
        return field;
    }

    /** The last view takes the space that is left. */
    private View column(View... views) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; i < views.length; i++) {
            column.addView(views[i], i < views.length - 1
                    ? new LinearLayout.LayoutParams(-1, -2) : new LinearLayout.LayoutParams(-1, 0, 1));
        }
        return column;
    }

    private ListView list(int id, String name, int count) {
        String[] rows = new String[count];
        for (int i = 0; i < count; i++) rows[i] = name + " " + (i + 1);
        ListView list = new ListView(this);
        list.setId(id);
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, rows));
        list.setOnItemClickListener((parent, view, position, rowId) -> status.setText("Tapped " + rows[position]));
        return list;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
