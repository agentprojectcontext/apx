package dev.apx.dictation

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/** Short snapshots of the open thought, never a stop/restart of the microphone. */
internal class VoiceWindow(private val streaming: Boolean = false, private val emit: (String, ByteArray) -> Unit) {
  companion object {
    const val RATE = 16000
    const val FRAME = RATE / 50 // 20 ms
  }
  private val samples = ShortArray(RATE * 25)
  private val levels = DoubleArray(samples.size / FRAME)
  private var size = 0
  private var floor = 0.004
  private var quiet = 0
  private var speech = 0
  private var next = 88

  fun push(frame: ShortArray) {
    require(frame.size == FRAME)
    frame.copyInto(samples, size)
    size += FRAME
    val n = size / FRAME
    val level = sqrt(frame.sumOf { it.toDouble() * it } / FRAME) / 32768
    levels[n - 1] = level
    floor = if (level < floor) level else floor + (level - floor) * 0.0005
    if (level >= (floor * 3).coerceIn(0.008, 0.04)) {
      speech++
      // Let the editor show pending words before the first preview is ready.
      if (speech == 10) emit("speech", byteArrayOf())
      quiet = 0
    } else quiet++
    // As on desktop, cut at a pause or at the quietest recent frame before Whisper's window fills.
    when {
      // The live decoder has already consumed these samples. Never replay the end into another sentence.
      streaming && (size == samples.size || (speech >= 150 && quiet >= 33) || (n >= 400 && quiet >= 18)) -> cut(n)
      streaming -> return
      (speech >= 150 && quiet >= 33) || (n >= 400 && quiet >= 18) -> cut(n - quiet / 2)
      size == samples.size -> cut((n - 75 until n).minBy { levels[it] } + 1)
      n >= next && speech >= 10 -> {
        emit("preview", wav(size))
        next = n + 48
      }
    }
  }

  private fun cut(frames: Int) {
    val count = frames * FRAME
    // The energy estimate schedules cuts, not recognition: keep even a soft voice.
    emit("piece", wav(count))
    samples.copyInto(samples, 0, count, size)
    levels.copyInto(levels, 0, frames, size / FRAME)
    size -= count
    quiet = 0
    speech = (0 until size / FRAME).count { levels[it] >= 0.008 }
    next = 48
  }

  fun finish() {
    emit("end", wav(size))
  }

  private fun wav(count: Int): ByteArray {
    // Don't ask Whisper to invent words for trailing silence. Use a lower threshold for soft endings.
    if ((0 until count / FRAME).count { levels[it] >= 0.003 } < 5) return byteArrayOf()
    val bytes = count * 2
    val out = ByteBuffer.allocate(44 + bytes).order(ByteOrder.LITTLE_ENDIAN)
    out.put("RIFF".toByteArray()).putInt(bytes + 36).put("WAVEfmt ".toByteArray())
    out.putInt(16).putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16)
    out.put("data".toByteArray()).putInt(bytes)
    out.asShortBuffer().put(samples, 0, count)
    return out.array()
  }
}
