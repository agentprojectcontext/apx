package dev.apx.voice

/** Playback is the evidence that the voice is audible; the engine may already be listening again. */
fun callPhase(phase: String, audible: Boolean): String = when {
  audible -> "speaking"
  phase == "speaking" -> "responding"
  phase in setOf("connecting", "preparing", "transcribing", "thinking") -> phase
  else -> "listening"
}
