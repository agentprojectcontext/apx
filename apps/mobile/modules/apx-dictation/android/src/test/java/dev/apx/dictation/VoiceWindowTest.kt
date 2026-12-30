package dev.apx.dictation

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.*
import org.junit.Test

class VoiceWindowTest {
  private val events = mutableListOf<Pair<String, ByteArray>>()
  private val window = VoiceWindow { state, data -> events.add(state to data) }
  private fun feed(n: Int, level: Short) = repeat(n) { window.push(ShortArray(VoiceWindow.FRAME) { level }) }

  @Test fun liveBeforeStopAndCorrectionsAtPauses() {
    feed(10, 3500)
    assertEquals("speech", events.single().first)
    assertTrue(events.single().second.isEmpty())
    feed(78, 3500)
    val (kind, bytes) = events.last()
    assertEquals("preview", kind)
    val wav = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    assertEquals("RIFF", String(bytes, 0, 4))
    assertEquals(16000, wav.getInt(24))
    assertEquals(88 * 640, wav.getInt(40))
    assertEquals(3500, wav.getShort(44).toInt())
    feed(80, 3500)
    feed(33, 0)
    assertEquals("piece", events.last().first)
    feed(60, 4200)
    window.finish()
    assertEquals("end", events.last().first)
    assertEquals(261 * 640, events.filter { it.first == "piece" || it.first == "end" }.sumOf { it.second.size - 44 })
  }

  @Test fun localDecoderAndCorrectionsShareExactCutsWithoutSnapshots() {
    val live = VoiceWindow(streaming = true) { state, data -> events.add(state to data) }
    repeat(183) { i -> live.push(ShortArray(320) { if (i < 150) 3000 else 0 }) }
    repeat(1300) { live.push(ShortArray(320) { 3000 }) }
    live.finish()
    assertFalse(events.any { it.first == "preview" })
    assertEquals(listOf(183, 1250, 50), events.filter { it.second.isNotEmpty() }.map { (it.second.size - 44) / 640 })
  }

  @Test fun noSpeechProducesNoAudio() {
    feed(500, 0)
    window.finish()
    assertTrue(events.all { it.second.isEmpty() })
  }

  @Test fun longSpeechNeverExceedsAWindowOrDropsSamples() {
    feed(4500, 3000)
    window.finish()
    assertTrue(events.all { it.second.size <= 25 * 32000 + 44 })
    assertEquals(90 * 32000, events.filter { it.first == "piece" || it.first == "end" }.sumOf { it.second.size - 44 })
  }
}
