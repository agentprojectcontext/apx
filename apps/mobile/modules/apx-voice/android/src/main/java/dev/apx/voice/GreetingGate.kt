package dev.apx.voice

/** Serializes cache publication with binding changes without holding a lock over network I/O. */
class GreetingGate {
  private var generation = 0L

  @Synchronized fun ticket(): Long = generation

  @Synchronized fun <T> current(ticket: Long, block: () -> T): T? =
    if (ticket == generation) block() else null

  @Synchronized fun invalidate(block: () -> Unit) {
    generation++
    block()
  }
}
