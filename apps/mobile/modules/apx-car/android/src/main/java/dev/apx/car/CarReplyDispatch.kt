package dev.apx.car

/** Replying to the connection notice must not accept an unrelated pending errand. */
object CarReplyDispatch {
  fun reply(notice: Boolean, text: String, toAgent: (String) -> Unit, toConversation: (String) -> Unit) {
    val words = text.trim()
    if (words.isEmpty()) return
    if (notice) toAgent(words) else toConversation(words)
  }
}
