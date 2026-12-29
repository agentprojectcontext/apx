package dev.apx.dictation

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import kotlin.concurrent.thread

class ApxDictationModule : Module() {
  private class Take(val session: Int) {
    @Volatile var stop = false
    @Volatile var cancelled = false
  }
  @Volatile private var active: Take? = null

  override fun definition() = ModuleDefinition {
    Name("ApxDictation")
    Events("words")
    AsyncFunction("start") { session: Int -> start(session) }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") { session: Int -> active?.takeIf { it.session == session }?.stop = true }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancel") { session: Int -> active?.takeIf { it.session == session }?.cancelled = true }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground { active?.cancelled = true }
    OnDestroy { active?.cancelled = true }
  }

  private fun start(session: Int): String {
    if (active != null) return "busy"
    val take = Take(session)
    val rate = VoiceWindow.RATE
    val mono = AudioFormat.CHANNEL_IN_MONO
    val pcm = AudioFormat.ENCODING_PCM_16BIT
    var input: AudioRecord? = null
    try {
      val minimum = AudioRecord.getMinBufferSize(rate, mono, pcm)
      if (minimum <= 0) return "unavailable"
      val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, mono, pcm, maxOf(rate, minimum * 2))
      input = mic
      mic.startRecording()
      check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
      active = take
      thread(name = "APX dictation") { record(take, mic) }
      return "started"
    } catch (e: Exception) {
      active = null
      input?.release()
      return if (e is SecurityException) "denied" else "unavailable"
    }
  }

  private fun record(take: Take, mic: AudioRecord) {
    fun emit(state: String, data: ByteArray = byteArrayOf()) {
      if (!take.cancelled) sendEvent("words", mapOf("session" to take.session, "state" to state,
        "data" to Base64.encodeToString(data, Base64.NO_WRAP)))
    }
    val window = VoiceWindow(::emit)
    var failed = false
    try {
      val frame = ShortArray(VoiceWindow.FRAME)
      var frames = 0
      var offset = 0
      while (!take.stop && !take.cancelled && frames < 90 * 50) {
        val n = mic.read(frame, offset, frame.size - offset)
        check(n > 0)
        offset += n
        if (offset == frame.size) {
          window.push(frame)
          frames++
          offset = 0
        }
      }
    } catch (_: Exception) {
      failed = true
    } finally {
      runCatching { mic.stop() }
      mic.release()
      active = null
    }
    if (failed) emit("error") else if (!take.cancelled) window.finish()
  }
}
