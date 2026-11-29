package dev.apx.car

/** One announcement per offer: the car's conversation when connected, otherwise the phone's action card. */
object CarOfferDelivery {
  fun deliver(
    alerts: List<CarAlert>,
    carConnected: Boolean,
    phone: (CarAlert) -> Unit,
    conversation: (CarAlert) -> Unit,
    cancelPhone: (CarAlert) -> Unit,
  ) {
    val added = CarAlertStore.put(alerts)
    if (carConnected && added.isNotEmpty()) {
      for (pending in CarAlertStore.all()) cancelPhone(pending)
    }
    for (alert in added) {
      if (carConnected) conversation(alert) else phone(alert)
    }
  }
}
