package com.botwmap

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.SharedPreferences
import android.os.Bundle
import android.webkit.WebView
import android.widget.EditText
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("p", MODE_PRIVATE)
        startServer(prefs)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.loadUrl("http://127.0.0.1:8766/app/index.html?follow=1")
        if (prefs.getString("token", "").isNullOrEmpty()) askToken(prefs)
    }

    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    private fun askToken(prefs: SharedPreferences) {
        val et = EditText(this)
        et.hint = "Token 32 karakter"
        AlertDialog.Builder(this)
            .setTitle("Token Mapa no relogio")
            .setView(et)
            .setCancelable(false)
            .setPositiveButton("Simpan") { _, _ ->
                prefs.edit().putString("token", et.text.toString().trim()).apply()
                web.reload()
            }
            .show()
    }

    private fun startServer(prefs: SharedPreferences) {
        if (started) return
        started = true
        thread {
            try {
                val ss = ServerSocket(8766, 50, InetAddress.getByName("127.0.0.1"))
                while (true) {
                    val s = ss.accept()
                    thread { try { handle(s, prefs) } catch (e: Exception) { } }
                }
            } catch (e: Exception) { }
        }
    }

    private fun handle(s: Socket, prefs: SharedPreferences) {
        s.use {
            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
            val out = BufferedOutputStream(s.getOutputStream())
            val line = reader.readLine() ?: return
            while (true) {
                val h = reader.readLine()
                if (h == null || h.isEmpty()) break
            }
            val parts = line.split(" ")
            if (parts.size < 2) return
            val method = parts[0]
            val path = URLDecoder.decode(parts[1].substringBefore("?"), "UTF-8")
            when {
                method == "OPTIONS" -> send(out, 204, "application/json", "{}".toByteArray())
                path == "/pos" ->
                    send(out, 200, "application/json", pos(prefs.getString("token", "") ?: "").toByteArray())
                path == "/ui-prefs" || path == "/config" || path == "/target" ->
                    send(out, 200, "application/json", "{\"ok\":true,\"uiPrefsGen\":0}".toByteArray())
                method != "GET" -> send(out, 200, "application/json", "{\"ok\":true}".toByteArray())
                else -> {
                    var name = if (path == "/") "app/index.html" else path.trimStart('/')
                    if (name.endsWith("/")) name += "index.html"
                    try {
                        assets.open(name).use { ins ->
                            head(out, 200, mime(name), -1)
                            ins.copyTo(out)
                        }
                    } catch (e: IOException) {
                        send(out, 404, "text/plain", "not found".toByteArray())
                    }
                }
            }
            out.flush()
        }
    }

    private fun head(out: BufferedOutputStream, code: Int, type: String, len: Int) {
        val sb = StringBuilder("HTTP/1.1 $code OK\r\nContent-Type: $type\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\n")
        sb.append("Access-Control-Allow-Private-Network: true\r\nConnection: close\r\n")
        if (len >= 0) sb.append("Content-Length: $len\r\n")
        sb.append("\r\n")
        out.write(sb.toString().toByteArray())
    }

    private fun send(out: BufferedOutputStream, code: Int, type: String, body: ByteArray) {
        head(out, code, type, body.size)
        out.write(body)
    }

    private fun mime(n: String): String = when (n.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html; charset=utf-8"
        "js" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "svg" -> "image/svg+xml"
        "mp3" -> "audio/mpeg"
        "ogg" -> "audio/ogg"
        "woff" -> "font/woff"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }

    private fun pos(token: String): String {
        return try {
            val c = URL("http://127.0.0.1:18880/v1/state.json?token=$token")
                .openConnection() as HttpURLConnection
            c.connectTimeout = 1500
            c.readTimeout = 1500
            val j = JSONObject(c.inputStream.bufferedReader().readText())
            val p = j.optJSONObject("player")
            if (j.optString("status") != "ready" || p == null) {
                "{\"app\":\"xnavi\",\"ok\":false,\"verified\":false}"
            } else {
                val x = p.getDouble("x")
                val y = p.getDouble("y")
                val z = p.getDouble("z")
                JSONObject()
                    .put("app", "xnavi").put("ok", true).put("verified", true).put("hasCam", false)
                    .put("gx", x).put("gy", y).put("gz", z)
                    .put("mx", x * 2 + 12000).put("my", z * 2 + 10000)
                    .put("rawHeading", p.optDouble("headingDegrees"))
                    .toString()
            }
        } catch (e: Exception) {
            "{\"app\":\"xnavi\",\"ok\":false,\"verified\":false}"
        }
    }

    companion object {
        @Volatile var started = false
    }
}
