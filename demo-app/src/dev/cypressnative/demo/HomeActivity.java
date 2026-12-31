package dev.cypressnative.demo;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.TextView;

public class HomeActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.home);
        ((TextView) findViewById(R.id.welcome)).setText("Welcome, " + getIntent().getStringExtra("email"));
        String[] orders = new String[40];
        for (int i = 0; i < orders.length; i++) orders[i] = "Order " + (i + 1);
        ListView list = findViewById(R.id.orders);
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, orders));
        list.setOnItemLongClickListener((parent, row, position, id) -> {
            new AlertDialog.Builder(this).setTitle("Options for " + orders[position]).setPositiveButton("Close", null).show();
            return true;
        });
        findViewById(R.id.sign_out).setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Sign out?")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Yes, sign out", (dialog, which) -> {
                    startActivity(new Intent(this, LoginActivity.class));
                    finish();
                })
                .show());
    }
}
