package com.yalincc.xnavimirror;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Server mini di 127.0.0.1:8766 (hanya bisa diakses dari HP ini):
 *   /pos       -> meniru xnavi; data dari recomp (127.0.0.1:18880)
 *   /botw/...  -> menyajikan peta dari assets/botw/ (isi folder app/ repo)
 *   lainnya    -> {"ok":false}
 */
final class PosBridge {
    static final int PORT = 8766;
    private static final String RECOMP = "http://127.0.0.1:18880/v1/state.json?token=";

    private static volatile ServerSocket server;
    private static volatile String token = "";
    private static volatile Context ctx;
    private static final ExecutorService POOL = Executors.newCachedThreadPool();

    private PosBridge() {}

    static synchronized void start(Context context, String recompToken) throws Exception {
        ctx = context.getApplicationContext();
        token = recompToken == null ? "" : recompToken.trim();
        if (server != null && !server.isClosed()) return;
        final ServerSocket s = new ServerSocket(PORT, 50, InetAddress.getByName("127.0.0.1"));
        server = s;
        POOL.execute(() -> {
            while (!s.isClosed()) {
                try {
                    final Socket c = s.accept();
                    POOL.execute(() -> handle(c));
                } catch (Exception ignored) { }
            }
        });
    }

    static synchronized void stop() {
        try { if (server != null) server.close(); } catch (Exception ignored) { }
        server = null;
    }

    private static void handle(Socket c) {
        try {
            BufferedReader reader = new BufferedReader(new InputStreamReader(c.getInputStream()));
            String line = reader.readLine();
            if (line == null) return;
            String h;
            while ((h = reader.readLine()) != null && !h.isEmpty()) { /* buang header */ }

            String[] parts = line.split(" ");
            String method = parts.length > 0 ? parts[0] : "";
            String raw = parts.length > 1 ? parts[1] : "/";
            int q = raw.indexOf('?');
            if (q >= 0) raw = raw.substring(0, q);
            int hs = raw.indexOf('#');
            if (hs >= 0) raw = raw.substring(0, hs);
            String path;
            try { path = URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8"); } catch (Exception e) { path = raw; }

            OutputStream out = c.getOutputStream();
            if ("OPTIONS".equals(method)) {
                sendBytes(out, "application/json", new byte[0]);
            } else if (path.equals("/pos")) {
                sendBytes(out, "application/json", buildPos().getBytes("UTF-8"));
            } else if (path.equals("/botw")) {
                out.write(("HTTP/1.1 301 Moved Permanently\r\nLocation: /botw/\r\n"
                        + "Content-Length: 0\r\nConnection: close\r\n\r\n").getBytes());
                out.flush();
            } else if (path.startsWith("/botw/")) {
                serveAsset(out, path);
            } else {
                sendBytes(out, "application/json", "{\"ok\":false}".getBytes("UTF-8"));
            }
        } catch (Exception ignored) {
        } finally {
            try { c.close(); } catch (Exception ignored) { }
        }
    }

    private static void serveAsset(OutputStream out, String path) throws Exception {
        if (path.contains("..")) { sendStatus(out, 400, "Bad Request"); return; }
        String rel = path.substring(1);               // botw/xxx
        if (rel.endsWith("/")) rel += "index.html";
        InputStream in;
        try {
            in = ctx.getAssets().open(rel);
        } catch (Exception e) {
            sendStatus(out, 404, "Not Found");
            return;
        }
        try {
            out.write(header(200, "OK", mime(rel), -1).getBytes());
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
        } finally {
            in.close();
        }
    }

    private static String mime(String f) {
        int i = f.lastIndexOf('.');
        String e = i < 0 ? "" : f.substring(i + 1).toLowerCase();
        switch (e) {
            case "html": case "htm": return "text/html; charset=utf-8";
            case "js": case "mjs": return "application/javascript; charset=utf-8";
            case "css": return "text/css; charset=utf-8";
            case "json": return "application/json; charset=utf-8";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "svg": return "image/svg+xml";
            case "ico": return "image/x-icon";
            case "mp3": return "audio/mpeg";
            case "ogg": return "audio/ogg";
            case "woff2": return "font/woff2";
            case "woff": return "font/woff";
            case "wasm": return "application/wasm";
            default: return "application/octet-stream";
        }
    }

    private static String header(int code, String msg, String type, int len) {
        return "HTTP/1.1 " + code + " " + msg + "\r\n"
                + "Content-Type: " + type + "\r\n"
                + (len >= 0 ? "Content-Length: " + len + "\r\n" : "")
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Methods: GET, OPTIONS\r\n"
                + "Access-Control-Allow-Headers: *\r\n"
                + "Access-Control-Allow-Private-Network: true\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
    }

    private static void sendBytes(OutputStream out, String type, byte[] b) throws Exception {
        out.write(header(200, "OK", type, b.length).getBytes());
        out.write(b);
        out.flush();
    }

    private static void sendStatus(OutputStream out, int code, String msg) throws Exception {
        out.write(header(code, msg, "text/plain", 0).getBytes());
        out.flush();
    }

    private static String buildPos() {
        if (token.isEmpty()) return notReady();
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(RECOMP + token).openConnection();
            conn.setConnectTimeout(800);
            conn.setReadTimeout(800);
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = br.readLine()) != null) sb.append(l);
            br.close();

            JSONObject j = new JSONObject(sb.toString());
            JSONObject p = j.optJSONObject("player");
            if (p == null || p.isNull("x") || p.isNull("z")) return notReady();

            String status = j.optString("status", "");
            if (!status.isEmpty() && !status.equals("ready")) return notReady();

            double x = p.getDouble("x");
            double y = p.optDouble("y", 0.0);
            double z = p.getDouble("z");

            // rumus dari locate.go xnavi
            double mx = 2.0 * x + 12000.0;
            double my = 2.0 * z + 10000.0;

            // heading sengaja tidak dikirim: peta menghitung arah dari gerakan
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("app", "xnavi");
            o.put("verified", true);
            o.put("mx", mx);
            o.put("my", my);
            o.put("gx", x);
            o.put("gy", y);
            o.put("gz", z);
            return o.toString();
        } catch (Exception e) {
            return notReady();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String notReady() {
        return "{\"ok\":false,\"app\":\"xnavi\",\"verified\":false}";
    }
  }
              
