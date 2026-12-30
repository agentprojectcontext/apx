package dev.apx.dictation

import android.content.Context
import java.io.File
import java.util.Locale
import java.util.zip.GZIPInputStream
import org.json.JSONArray

/** Owned by one decoder thread, for one microphone take. Never load the library at app startup. */
internal class Tiny(context: Context) : AutoCloseable {
  private external fun load(pack: String, vad: String): Long
  private external fun open(models: Long, lang: String): Long
  private external fun read(session: Long, frame: ShortArray?): ByteArray
  private external fun closeSession(session: Long)
  private external fun unload(models: Long)
  private val language = Locale.getDefault().language.takeIf { it in setOf("es", "pt", "it") } ?: "en"
  private val models: Long
  private var session = 0L
  private val committed = StringBuilder()
  private var preview = ""

  init {
    System.loadLibrary("apxtiny")
    val pack = File(context.cacheDir, "tiny.tzf")
    val vad = File(context.cacheDir, "tiny.onnx")
    fun extract(asset: String, file: File) {
      context.assets.open("tiny/$asset.gz").use { input ->
        GZIPInputStream(input).use { stream -> file.outputStream().use { stream.copyTo(it) } }
      }
    }
    try {
      extract("en-es-it-pt.tzf", pack)
      extract("silero_vad.onnx", vad)
      models = load(pack.path, vad.path)
      check(models != 0L)
    } finally {
      pack.delete()
      vad.delete()
    }
  }

  private fun StringBuilder.appendWords(words: JSONArray) {
    for (i in 0 until words.length()) {
      val word = words.getJSONObject(i)
      if (isNotEmpty() && !word.optBoolean("join")) append(' ')
      append(word.getString("text"))
    }
  }

  private fun consume(frame: ShortArray?): String? {
    val json = read(session, frame)
    if (json.size <= 2) return null
    val events = JSONArray(json.toString(Charsets.UTF_8))
    var current = preview
    for (i in 0 until events.length()) {
      val event = events.getJSONObject(i)
      when (event.getString("type")) {
        "commit" -> {
          committed.appendWords(event.getJSONArray("words"))
          current = committed.toString()
        }
        "partial" -> current = buildString {
          append(committed)
          appendWords(event.getJSONArray("open"))
          appendWords(event.getJSONArray("tail"))
        }
      }
    }
    if (current == preview) return null
    preview = current
    return current
  }

  fun push(frame: ShortArray): String? {
    if (session == 0L) {
      session = open(models, language)
      check(session != 0L)
    }
    return consume(frame)
  }

  fun finish(): String {
    if (session == 0L) return ""
    consume(null)
    closeSession(session)
    session = 0L
    val result = committed.toString().trim()
    committed.clear()
    preview = ""
    return result
  }

  override fun close() {
    if (session != 0L) closeSession(session)
    unload(models)
  }
}
