package dev.apx.voice

import org.junit.Assert.assertEquals
import org.junit.Test

class CallPhaseTest {
  @Test fun audiblePlaybackWinsOverAnEngineAlreadyListeningOrPreparing() {
    for (phase in listOf("connecting", "preparing", "listening", "thinking", "transcribing", "speaking")) {
      assertEquals("speaking", callPhase(phase, true))
    }
  }

  @Test fun withoutPlaybackOnlyConfirmedPhasesAreShown() {
    for (phase in listOf("connecting", "preparing", "transcribing", "thinking", "listening")) {
      assertEquals(phase, callPhase(phase, false))
    }
    assertEquals("responding", callPhase("speaking", false))
  }
}
