package dev.apx.car

enum class CarAnswerOutcome { RECORDED, NOT_RECORDED, ROUTE_FAILED }

/** The answer and navigation outcome used by the spoken reply and car screen. */
object CarAnswerFlow {
  fun answer(
    alert: CarAlert,
    action: String,
    record: ((CarAlert?) -> Unit) -> Unit,
    open: (CarAlert) -> Boolean,
    done: (CarAnswerOutcome) -> Unit,
  ) {
    record { latest ->
      if (latest == null || latest.id != alert.id) {
        // Going to the shown place still works offline; an old stop route can restore the wrong destination.
        if (action == CarActions.NAVIGATE) open(alert)
        done(CarAnswerOutcome.NOT_RECORDED)
      } else {
        val opened = !CarActions.opensRoute(action) || open(latest)
        done(if (opened) CarAnswerOutcome.RECORDED else CarAnswerOutcome.ROUTE_FAILED)
      }
    }
  }
}
