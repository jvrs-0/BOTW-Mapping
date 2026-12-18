package com.yalincc.xnavimirror;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Server HTTP kecil di 127.0.0.1:8766.
 *   /pos      -> posisi dari recomp (127.0.0.1:18880), format mirip xnavi
 *   /botw/... -> file peta dari assets/botw/
 *   lainnya   -> {"ok":false}
 */
public final class PosBridge {
    public static final int PORT = 8766;
    private static final String RECOMP_STATE = "http://127.0.0.1:18880/v1/state.json";

    private static ServerSocket server;
    private static ExecutorService pool;
    private static AssetManager assets;
    private static volatile String token = "";
    private static volatile boolean running = false;

    private PosBridge() {}

    public static synchronized void start(Context ctx, String t) throws IOException {
        token = (t == null) ? "" : t.trim();
        assets = ctx.getApplicationContext().getAssets();
        if (running) return;

        final ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT));
        server = ss;
        pool = Executors.newCachedThreadPool();
        running = true;

        Thread acceptor = new Thread(() -> {
            while (running) {
                try {
                    final Socket s = ss.accept();
                    pool.execute(() -> handle(s));
                } catch (IOException e) {
                    break;
                }
            }
        }, "PosBridge-accept");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    public static synchronized void stop() {
        running = false;
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        server = null;
        if (pool != null) pool.shutdownNow();
        pool = null;
    }

    /* ---------- penanganan request ---------- */

    private static void handle(Socket s) {
        try {
            s.setSoTimeout(8000);
            BufferedReader in = new BufferedReader(
                    new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
            OutputStream out = s.getOutputStream();

            String line = in.readLine();
            if (line == null) return;
            String l;
            while ((l = in.readLine()) != null && !l.isEmpty()) {
                // abaikan header
            }

            String[] parts = line.split(" ");
            String method = parts.length > 0 ? parts[0] : "";
            String target = parts.length > 1 ? parts[1] : "/";

            String path = target;
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);

            if (method.equals("OPTIONS")) {
                sendBytes(out, 204, "No Content", "text/plain", new byte[0]);
            } else if (path.equals("/pos")) {
                sendBytes(out, 200, "OK", "application/json; charset=utf-8",
                        buildPos().getBytes(StandardCharsets.UTF_8));
            } else if (path.equals("/botw") || path.startsWith("/botw/")) {
                serveAsset(out, path);
            } else {
                sendBytes(out, 200, "OK", "application/json; charset=utf-8",
                        "{\"ok\":false}".getBytes(StandardCharsets.UTF_8));
            }
            out.flush();
        } catch (Exception ignored) {
        } finally {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static void sendHeaders(OutputStream out, int code, String msg, String type, long len)
            throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(' ').append(msg).append("\r\n");
        sb.append("Content-Type: ").append(type).append("\r\n");
        sb.append("Content-Length: ").append(len).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Allow-Private-Network: true\r\n");
        sb.append("Access-Control-Allow-Methods: GET, OPTIONS\r\n");
        sb.append("Access-Control-Allow-Headers: *\r\n");
        sb.append("Cache-Control: no-store\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void sendBytes(OutputStream out, int code, String msg, String type, byte[] body)
            throws IOException {
        sendHeaders(out, code, msg, type, body.length);
        out.write(body);
    }

    /* ---------- peta dari assets ---------- */

    private static void serveAsset(OutputStream out, String path) throws IOException {
        String rel = path.length() > 6 ? path.substring(6) : ""; // buang "/botw/"
        if (rel.contains("..")) {
            sendBytes(out, 403, "Forbidden", "text/plain", "forbidden".getBytes(StandardCharsets.UTF_8));
            return;
        }
        if (rel.isEmpty() || rel.endsWith("/")) rel = rel + "index.html";
        try {
            rel = java.net.URLDecoder.decode(rel.replace("+", "%2B"), "UTF-8");
        } catch (Exception ignored) {
        }

        InputStream in;
        try {
            in = assets.open("botw/" + rel);
        } catch (IOException e) {
            sendBytes(out, 404, "Not Found", "text/plain", "not found".getBytes(StandardCharsets.UTF_8));
            return;
        }
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            byte[] data = bo.toByteArray();
            sendBytes(out, 200, "OK", mime(rel), data);
        } finally {
            in.close();
        }
    }

    private static String mime(String name) {
        String n = name.toLowerCase(Locale.US);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html; charset=utf-8";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".ttf")) return "font/ttf";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".ogg")) return "audio/ogg";
        if (n.endsWith(".wasm")) return "application/wasm";
        if (n.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    /* ---------- posisi dari recomp ---------- */

    private static String waiting() {
        return "{\"ok\":false,\"xnavi\":true,\"verified\":false}";
    }

    private static String buildPos() {
        HttpURLConnection c = null;
        try {
            String u = RECOMP_STATE + "?token=" + java.net.URLEncoder.encode(token, "UTF-8");
            c = (HttpURLConnection) new URL(u).openConnection();
            c.setConnectTimeout(1500);
            c.setReadTimeout(1500);
            c.setRequestProperty("Connection", "close");
            if (c.getResponseCode() != 200) return waiting();

            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();

            JSONObject o = new JSONObject(bo.toString("UTF-8"));
            Double x = findNum(o, "x");
            Double z = findNum(o, "z");
            if (x == null || z == null) return waiting();

            double mx = 2.0 * x + 12000.0;
            double my = 2.0 * z + 10000.0;
            return String.format(Locale.US,
                    "{\"ok\":true,\"xnavi\":true,\"verified\":true,\"mx\":%.2f,\"my\":%.2f,\"x\":%.2f,\"z\":%.2f}",
                    mx, my, x, z);
        } catch (Exception e) {
            return waiting();
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Cari angka di level atas, lalu di objek bersarang yang umum dipakai. */
    private static Double findNum(JSONObject o, String key) {
        if (o.has(key) && !o.isNull(key)) return o.optDouble(key);
        String[] nests = {"pos", "position", "player", "link", "state"};
        for (String nk : nests) {
            JSONObject sub = o.optJSONObject(nk);
            if (sub != null && sub.has(key) && !sub.isNull(key)) return sub.optDouble(key);
        }
        return null;
    }
}
