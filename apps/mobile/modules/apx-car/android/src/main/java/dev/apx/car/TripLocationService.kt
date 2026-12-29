package dev.apx.car

import android.Manifest
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Sends one position at a time during an authorized trip. Off-screen creation of the location foreground service
 * also requires explicit Android background location; the live core privacy check still precedes every subscription.
 */
class TripLocationService : Service() {
  private lateinit var locations: LocationManager
  private var session = ""
  private var lastUploadMs = 0L
  private var listening = false
  private var acceptedAfterNanos = 0L
  private var lastFix: Location? = null
  private val beat = Handler(Looper.getMainLooper())

  // A car stopped at a light gets no new fix (150 m), but an offer found by a search that just ended waits for its next
  // point: the last fix is sent again on a timer, under the same upload floor.
  private val heartbeat = object : Runnable {
    override fun run() {
      if (!current()) return
      publish(lastFix)
      beat.postDelayed(this, HEARTBEAT_MS)
    }
  }

  private val privacyCheck = object : Runnable {
    override fun run() {
      if (!current()) {
        stopSelf()
        return
      }
      TripPrivacy.validate(this@TripLocationService, unreachable = {
        if (running) beat.postDelayed(this, PRIVACY_RETRY_MS)
      }) {
        if (running) beat.postDelayed(this, PRIVACY_CHECK_MS)
      }
    }
  }

  // The first check had no answer: no coordinates are read until one comes, tried again every PRIVACY_RETRY_MS.
  private val startCheck = object : Runnable {
    override fun run() {
      if (current() && !listening) startTrip()
    }
  }

  private val listener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      if (!current() || !listening || location.elapsedRealtimeNanos < acceptedAfterNanos) return
      lastFix = location
      val prefs = CarPrefs(this@TripLocationService)
      point = TripPoint(prefs.tripId, prefs.tripPrivacyRevision, Location(location))
      publish(location)
    }

    @Deprecated("Required below API 29")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

    override fun onProviderEnabled(provider: String) {}

    override fun onProviderDisabled(provider: String) {}
  }

  override fun onCreate() {
    super.onCreate()
    locations = getSystemService(Context.LOCATION_SERVICE) as LocationManager
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val prefs = CarPrefs(this)
    if (!TripController.canTrack(prefs) || intent?.getStringExtra(EXTRA_TRIP) != prefs.tripId) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    // Permission first: startForeground with the location type throws without it.
    if (!TripController.granted(this, Manifest.permission.ACCESS_FINE_LOCATION) &&
      !TripController.granted(this, Manifest.permission.ACCESS_COARSE_LOCATION)
    ) {
      prefs.setError(carString(R.string.apx_car_error_location))
      TripController.publishStatus(this)
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(CarNotifications.TRIP_ID, CarNotifications.trip(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      } else {
        startForeground(CarNotifications.TRIP_ID, CarNotifications.trip(this))
      }
    } catch (refused: RuntimeException) {
      // Not allowed from the background right now (SecurityException or ForegroundServiceStartNotAllowedException):
      // the app retries when it is opened.
      Log.w(TAG, "location service refused: ${refused.javaClass.simpleName}")
      prefs.setError(carString(R.string.apx_car_error_background))
      TripController.publishStatus(this)
      stopSelf()
      return START_NOT_STICKY
    }
    if (prefs.lastError == carString(R.string.apx_car_error_background) || prefs.lastError == carString(R.string.apx_car_error_location)) {
      prefs.setError(null)
    }
    if (session != prefs.tripId) {
      reset()
      session = prefs.tripId
    }
    running = true
    CarGreeting.update(this)
    if (!listening) startTrip()
    TripController.publishStatus(this)
    return START_NOT_STICKY
  }

  private fun startTrip() {
    TripPrivacy.validate(this, beginning = true, unreachable = {
      if (running) beat.postDelayed(startCheck, PRIVACY_RETRY_MS)
    }) {
      if (!current()) {
        stopSelf()
        return@validate
      }
      acceptedAfterNanos = SystemClock.elapsedRealtimeNanos()
      requestUpdates()
      tracking = listening
      TripController.publishStatus(this)
      CarGreeting.update(this)
      beat.removeCallbacks(heartbeat)
      beat.postDelayed(heartbeat, HEARTBEAT_MS)
      beat.removeCallbacks(privacyCheck)
      beat.postDelayed(privacyCheck, PRIVACY_CHECK_MS)
    }
  }

  private fun current(): Boolean {
    val prefs = CarPrefs(this)
    return running && session == prefs.tripId && TripController.canTrack(prefs)
  }

  private fun reset() {
    session = ""
    lastUploadMs = 0L
    beat.removeCallbacks(startCheck)
    beat.removeCallbacks(heartbeat)
    beat.removeCallbacks(privacyCheck)
    TripPrivacy.cancel()
    lastFix = null
    try {
      locations.removeUpdates(listener)
    } catch (_: RuntimeException) {
    }
    listening = false
    running = false
    tracking = false
    point = null
  }

  override fun onDestroy() {
    reset()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun requestUpdates() {
    for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
      try {
        if (!locations.isProviderEnabled(provider)) continue
        locations.requestLocationUpdates(provider, MIN_INTERVAL_MS, MIN_DISTANCE_M, listener, Looper.getMainLooper())
        listening = true
      } catch (unavailable: RuntimeException) {
        Log.w(TAG, "provider $provider unavailable: ${unavailable.javaClass.simpleName}")
      }
    }
  }

  private fun publish(location: Location?) {
    if (location == null) return
    val prefs = CarPrefs(this)
    if (!current()) {
      stopSelf()
      return
    }
    val now = SystemClock.elapsedRealtime()
    if (lastUploadMs != 0L && now - lastUploadMs < MIN_UPLOAD_MS) return
    lastUploadMs = now
    val params = JSONObject()
      .put("trip_id", prefs.tripId)
      .put("consent_revision", prefs.tripPrivacyRevision)
      .put("lat", location.latitude)
      .put("lon", location.longitude)
      .put("at", isoNow())
    if (location.hasAccuracy()) params.put("accuracy_m", location.accuracy.toDouble().coerceIn(0.0, 100_000.0))
    if (location.hasSpeed()) params.put("speed_mps", location.speed.toDouble().coerceIn(0.0, 120.0))
    if (location.hasBearing()) params.put("heading_deg", location.bearing.toDouble().coerceIn(0.0, 360.0))
    val app = applicationContext
    CoreClient.sendWithCode(app, "car.position", params) { result, code ->
      beat.post {
        val current = CarPrefs(app)
        TripPositionReply.handle(current.active, current.tripActive, current.tripId, current.tripPrivacyRevision,
          params.optString("trip_id"), params.optString("consent_revision"),
          TripPositionReply.outcome(result?.optBoolean("active", false), code),
          revoke = { TripController.revokePrivacy(app) },
          deliver = {
            current.markSent()
            ApxCarWidget.afterPoint(app)
            CarAnswers.deliver(app, CarAlert.list(result?.optJSONArray("alerts")))
          })
      }
    }
  }

  companion object {
    private const val EXTRA_TRIP = "trip"
    private const val TAG = "ApxCar"

    // 30 s / 150 m: a geofence of a few hundred metres is not crossed between two samples at city speed, and a drive
    // costs a few hundred requests.
    private const val MIN_INTERVAL_MS = 30_000L
    private const val MIN_DISTANCE_M = 150f
    private const val MIN_UPLOAD_MS = 25_000L
    private const val PRIVACY_CHECK_MS = 5_000L
    private const val HEARTBEAT_MS = 30_000L
    private const val PRIVACY_RETRY_MS = 15_000L

    /** In the foreground and following the trip. */
    @Volatile
    var running = false
      private set

    /** The core allowed sharing and a location provider is subscribed. */
    @Volatile
    var tracking = false
      private set

    @Volatile
    private var point: TripPoint<Location>? = null

    fun authorizedPoint(context: Context): Location? {
      val prefs = CarPrefs(context)
      if (!TripController.granted(context, Manifest.permission.ACCESS_FINE_LOCATION) &&
        !TripController.granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)) return null
      val current = point?.read(TripController.canTrack(prefs), tracking, prefs.tripId, prefs.tripPrivacyRevision)
      return current?.let { Location(it) }
    }

    /** Starts it unless it already runs: a repeated start from the background would be refused for nothing. */
    fun start(context: Context) {
      val prefs = CarPrefs(context)
      if (running || !TripController.canTrack(prefs)) return
      // Checked here too: a service started in the foreground that then cannot go foreground is an error on Android.
      if (!TripController.granted(context, Manifest.permission.ACCESS_FINE_LOCATION) &&
        !TripController.granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)
      ) {
        prefs.setError(context.carString(R.string.apx_car_error_location))
        return
      }
      try {
        ContextCompat.startForegroundService(context, Intent(context, TripLocationService::class.java).putExtra(EXTRA_TRIP, prefs.tripId))
      } catch (refused: RuntimeException) {
        Log.w(TAG, "location service not started: ${refused.javaClass.simpleName}")
        CarPrefs(context).setError(context.carString(R.string.apx_car_error_background))
      }
    }

    fun stop(context: Context) {
      point = null
      tracking = false
      running = false
      try {
        context.stopService(Intent(context, TripLocationService::class.java))
      } catch (_: RuntimeException) {
      }
    }
  }
}
