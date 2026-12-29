package dev.apx.voice

internal class ConnectionNotice(private val promote: () -> Boolean) {
  // onStartCommand runs on the main thread. Only a new service needs to post again after a swipe.
  private var foreground = false

  fun ensure(): Boolean {
    if (!foreground) foreground = promote()
    return foreground
  }
}
