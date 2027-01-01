package dev.cypressnative.demo;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

public class LoginActivity extends Activity implements TextWatcher {
    private static final int FAKE_NETWORK_MS = 800;
    private EditText email, password;
    private Button signIn;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (DeviceActivity.askIfLocked(this)) return;
        setContentView(R.layout.login);
        email = findViewById(R.id.email);
        password = findViewById(R.id.password);
        signIn = findViewById(R.id.sign_in);
        email.addTextChangedListener(this);
        password.addTextChangedListener(this);
        signIn.setOnClickListener(v -> submit());
    }

    private void submit() {
        TextView error = findViewById(R.id.error);
        View loading = findViewById(R.id.loading);
        error.setVisibility(View.GONE);
        loading.setVisibility(View.VISIBLE);
        signIn.setEnabled(false);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            loading.setVisibility(View.GONE);
            signIn.setEnabled(true);
            if (password.getText().toString().equals("cypress123")) {
                startActivity(new Intent(this, HomeActivity.class).putExtra("email", email.getText().toString()));
                finish();
            } else {
                error.setText("Wrong email or password");
                error.setVisibility(View.VISIBLE);
            }
        }, FAKE_NETWORK_MS);
    }

    @Override public void afterTextChanged(Editable s) {
        signIn.setEnabled(email.length() > 0 && password.length() > 0);
    }
    @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
    @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
}
