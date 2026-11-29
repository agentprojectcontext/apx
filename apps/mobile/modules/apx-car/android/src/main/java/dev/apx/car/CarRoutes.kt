package dev.apx.car

object CarRoutes {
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
