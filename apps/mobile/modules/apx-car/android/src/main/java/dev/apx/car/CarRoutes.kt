package dev.apx.car

object CarRoutes {
  fun answeredUrl(action: String, original: String?, latest: CarAlert?): String? {
    if (latest != null) return latest.urlFor(action)
    if (action == CarActions.ADD_STOP) return null
    return original?.takeIf { it.isNotBlank() }
  }

  fun open(
    action: String,
    url: String?,
    car: () -> Boolean,
    maps: (String) -> Boolean,
  ): Boolean {
    if (!CarActions.opensRoute(action)) return false
    // A single geo target replaces the destination; adding a stop needs the complete route URL.
    if (action == CarActions.NAVIGATE && car()) return true
    val route = url?.takeIf { it.isNotBlank() } ?: return false
    return maps(route)
  }
}
