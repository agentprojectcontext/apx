package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class CarReplyDispatchTest {
  @Test fun noticeReplyNeverAnswersAnExistingOffer() {
    val agent = mutableListOf<String>()
    val conversation = mutableListOf<String>()
    for (text in listOf("Sí", "Vamos", "Otro lugar", "Gracias")) {
      CarReplyDispatch.reply(true, text, agent::add, conversation::add)
    }
    assertEquals(listOf("Sí", "Vamos", "Otro lugar", "Gracias"), agent)
    assertTrue(conversation.isEmpty())
  }

  @Test fun offerReplyKeepsTheExistingConversation() {
    val conversation = mutableListOf<String>()
    CarReplyDispatch.reply(false, " Otro lugar ", { fail("must not bypass offer") }, conversation::add)
    assertEquals(listOf("Otro lugar"), conversation)
  }

  @Test fun emptyRepliesDoNotCreateMessages() {
    for (notice in listOf(true, false)) {
      CarReplyDispatch.reply(notice, "  ", { fail("empty agent message") }, { fail("empty offer message") })
    }
  }
}
