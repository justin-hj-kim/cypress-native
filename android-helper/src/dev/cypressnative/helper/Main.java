package dev.cypressnative.helper;

import android.net.Credentials;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Runs on the device as the adb shell user, started with app_process. Nothing is installed.
 * Speaks newline-delimited JSON over an abstract local socket, reached through `adb forward`.
 */
public final class Main {
    /** How long to outlive the last client. Long enough to reconnect, short enough not to linger after a crash. */
    private static final long ORPHAN_EXIT_MS = 3_000;
    private static final long FIRST_CLIENT_MS = 30_000;
    private static final int ROOT_UID = 0;
    private static final int SHELL_UID = 2000;

    private static final AtomicInteger clients = new AtomicInteger();
    private static volatile long exitAt = SystemClock.uptimeMillis() + FIRST_CLIENT_MS;
    /** Undoes changes made to the device's settings. Runs here so it happens even if Cypress crashed. */
    private static volatile String restoreCommand;
    /** Runs every second, such as to keep reporting a location. Empty for nothing. */
    private static volatile String repeatCommand = "";
    private static final long REPEAT_MS = 1_000;

    public static void main(String[] args) throws Exception {
        String socketName = args[0];
        Looper.prepareMainLooper();
        Device device = new Device();
        LocalServerSocket server = new LocalServerSocket(socketName);
        startOrphanWatchdog(device);
        startRepeating();
        System.out.println("READY");
        while (true) {
            LocalSocket client = server.accept();
            Credentials peer = client.getPeerCredentials();
            // Only adb may drive the device: other apps can see abstract sockets too.
            if (peer.getUid() != SHELL_UID && peer.getUid() != ROOT_UID) {
                client.close();
                continue;
            }
            clients.incrementAndGet();
            new Thread(() -> serve(client, device)).start();
        }
    }

    private static void startOrphanWatchdog(Device device) {
        Thread watchdog = new Thread(() -> {
            while (clients.get() > 0 || SystemClock.uptimeMillis() < exitAt) SystemClock.sleep(250);
            exit(device);
        });
        watchdog.setDaemon(true);
        watchdog.start();
    }

    private static void startRepeating() {
        Thread thread = new Thread(() -> {
            while (true) {
                SystemClock.sleep(REPEAT_MS);
                try {
                    if (!repeatCommand.isEmpty()) run(repeatCommand);
                } catch (Exception e) {
                    System.err.println("Could not repeat a command: " + e);
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
    }

    private static void run(String command) throws Exception {
        Runtime.getRuntime().exec(new String[] {"sh", "-c", command}).waitFor();
    }

    private static void exit(Device device) {
        repeatCommand = "";
        try {
            device.cleanUp();
        } catch (Exception e) {
            System.err.println("Could not remove the fingerprint: " + e);
        }
        try {
            if (restoreCommand != null) run(restoreCommand);
        } catch (Exception e) {
            System.err.println("Could not restore device settings: " + e);
        }
        System.exit(0);
    }

    private static void serve(LocalSocket client, Device device) {
        try (LocalSocket socket = client;
             BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
             BufferedWriter out = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) {
                out.write(handle(line, device).toString());
                out.write('\n');
                out.flush();
            }
        } catch (Exception e) {
            // The client went away. The next one gets its own thread.
        } finally {
            exitAt = SystemClock.uptimeMillis() + ORPHAN_EXIT_MS;
            clients.decrementAndGet();
        }
    }

    private static JSONObject handle(String line, Device device) throws Exception {
        JSONObject response = new JSONObject();
        try {
            JSONObject request = new JSONObject(line);
            response.put("id", request.getLong("id"));
            String op = request.getString("op");
            if (op.equals("restoreOnExit")) {
                restoreCommand = request.getString("command");
                response.put("result", true);
            } else if (op.equals("repeat")) {
                repeatCommand = request.getString("command");
                response.put("result", true);
            } else if (op.equals("shutdown")) {
                exit(device);
            } else {
                synchronized (device) {
                    response.put("result", device.run(op, request));
                }
            }
        } catch (Throwable e) {
            response.put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
        }
        return response;
    }
}
