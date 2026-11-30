package dev.apx.car.auto

import android.content.Context
import android.location.Location
import dev.apx.car.CarErrand
import dev.apx.car.CoreClient
import dev.apx.car.TripLocationService
import org.json.JSONObject

/** Search and map centering reuse an authorized trip point, never a separate Android location read. */
internal object NearbySearch {
  private const val PREVIEW_TIMEOUT_MS = 70_000

  fun lastPoint(context: Context): Location? = TripLocationService.authorizedPoint(context)

  fun preview(context: Context, taskId: String): CarErrand? {
    val at = lastPoint(context) ?: return null
    return try {
      val params = JSONObject().put("lat", at.latitude).put("lon", at.longitude)
      if (at.hasBearing()) params.put("heading_deg", at.bearing.toDouble().coerceIn(0.0, 360.0))
      val errands = CoreClient.call(context, "car.preview", params, PREVIEW_TIMEOUT_MS).optJSONArray("errands")
      (0 until (errands?.length() ?: 0)).mapNotNull { errands?.optJSONObject(it)?.let(CarErrand::from) }
        .firstOrNull { it.taskId == taskId }
    } catch (_: Exception) {
      null
    }
  }
}
