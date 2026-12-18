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
