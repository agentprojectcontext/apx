package dev.apx.car

import android.content.Context

/** A connection notice uses the car's text notifications, without speech, a microphone or chat history. */
object CarGreeting {
  @Synchronized
  fun update(context: Context, disconnected: Boolean = false) {
    val app = context.applicationContext
    val prefs = CarPrefs(app)
    CarGreetingFlow(
      { prefs.greetedTrip }, { prefs.setGreetedTrip(it) },
      { CarConversation.postNotice(app, app.carString(R.string.apx_car_connection_greeting)) },
      {},
    ).update(prefs.active, prefs.tripId, TripController.sources().car, disconnected, TripLocationService.tracking)
  }
}
