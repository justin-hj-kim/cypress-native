package dev.cypressnative.demo;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.net.URL;
import java.util.ArrayList;

/**
 * Screens that are hard to swipe: a fixed header and footer on top of the content, a row that swipes sideways,
 * a list inside a page, and a feed that never ends. Opened with cypress-native-demo://page or ://feed.
 * With ?server=http://… the feed waits for that server before it adds rows, and shows no spinner.
 */
public class ShopActivity extends Activity {
    private static final int LOAD_MS = 600;

    private TextView status;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        boolean isFeed = getIntent().getData() != null && "feed".equals(getIntent().getData().getHost());
        root.addView(isFeed ? feed() : page());
        root.addView(bar(R.id.header, isFeed ? "Feed" : "Shop", null), new FrameLayout.LayoutParams(-1, dp(64), Gravity.TOP));
        status = new TextView(this);
        status.setId(R.id.status);
        status.setText("Nothing tapped");
        root.addView(bar(R.id.footer, null, status), new FrameLayout.LayoutParams(-1, dp(88), Gravity.BOTTOM));
        setContentView(root);
    }

    private View page() {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(0, dp(64), 0, dp(88));

        LinearLayout row = new LinearLayout(this);
        for (int i = 1; i <= 15; i++) row.addView(button("Filter " + i));
        HorizontalScrollView filters = new HorizontalScrollView(this);
        filters.setId(R.id.filters);
        filters.addView(row);
        column.addView(filters);

        for (int i = 1; i <= 8; i++) column.addView(button("Product " + i), new LinearLayout.LayoutParams(-1, dp(72)));

        String[] reviews = new String[30];
        for (int i = 0; i < reviews.length; i++) reviews[i] = "Review " + (i + 1);
        ListView inner = new ListView(this);
        inner.setId(R.id.reviews);
        inner.setNestedScrollingEnabled(true);
        inner.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, reviews));
        // Without this the page takes over every vertical touch, as Android advises against but apps do anyway.
        inner.setOnTouchListener((view, event) -> { view.getParent().requestDisallowInterceptTouchEvent(true); return false; });
        column.addView(inner, new LinearLayout.LayoutParams(-1, dp(220)));

        for (int i = 9; i <= 20; i++) column.addView(button("Product " + i), new LinearLayout.LayoutParams(-1, dp(72)));
        EditText note = new EditText(this);
        note.setId(R.id.note);
        note.setHint("Delivery note");
        column.addView(note);
        CheckBox terms = new CheckBox(this);
        terms.setText("Accept terms");
        column.addView(terms);
        column.addView(button("Place order"));

        ScrollView scroll = new ScrollView(this);
        scroll.setId(R.id.page);
        scroll.addView(column);
        return scroll;
    }

    /** Loads 20 more rows, a moment after the last one shows, for ever. */
    private View feed() {
        String server = getIntent().getData().getQueryParameter("server");
        ArrayList<String> posts = new ArrayList<>();
        ListView list = new ListView(this);
        list.setId(R.id.feed);
        list.setClipToPadding(false);
        list.setPadding(0, dp(64), 0, dp(88));
        if (server == null) list.addFooterView(new ProgressBar(this));
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, posts);
        list.setAdapter(adapter);
        list.setOnItemClickListener((parent, view, position, id) -> status.setText("Tapped Post " + (position + 1)));
        boolean[] loading = {false};
        Runnable load = () -> {
            for (int i = 0; i < 20; i++) posts.add("Post " + (posts.size() + 1));
            loading[0] = false;
            adapter.notifyDataSetChanged();
        };
        list.setOnScrollListener(new AbsListView.OnScrollListener() {
            @Override public void onScrollStateChanged(AbsListView view, int state) { }

            @Override public void onScroll(AbsListView view, int first, int visible, int total) {
                if (loading[0] || first + visible < total) return;
                loading[0] = true;
                if (server == null) list.postDelayed(load, LOAD_MS);
                else new Thread(() -> { fetch(server); list.post(load); }).start();
            }
        });
        return list;
    }

    private static void fetch(String url) {
        try {
            new URL(url).openStream().close();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private View bar(int id, String title, View content) {
        FrameLayout bar = new FrameLayout(this);
        bar.setId(id);
        bar.setClickable(true);
        bar.setBackgroundColor(Color.rgb(75, 85, 235));
        bar.setElevation(dp(4));
        if (content == null) {
            content = new TextView(this);
            ((TextView) content).setText(title);
        }
        ((TextView) content).setTextColor(Color.WHITE);
        bar.addView(content, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        return bar;
    }

    private Button button(String text) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setOnClickListener(v -> status.setText("Tapped " + text));
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
