package dev.apx.voice

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.SystemClock
import android.os.storage.StorageManager
import android.system.ErrnoException
import android.system.OsConstants
import java.io.File
import java.io.FileNotFoundException
import java.io.RandomAccessFile

/** Private, seekable view of a growing fast-start MP4. Only the player's IO thread waits for bytes. */
class PreviewProvider : ContentProvider() {
  override fun onCreate() = true
  override fun getType(uri: Uri) = "video/mp4"
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0
  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
  override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    val ctx = requireNotNull(context)
    val name = uri.lastPathSegment.orEmpty()
    val total = uri.getQueryParameter("bytes")?.toLongOrNull() ?: throw FileNotFoundException()
    if (mode != "r" || total <= 0 || !name.matches(Regex("[a-zA-Z0-9_-]+\\.mp4")) || Build.VERSION.SDK_INT < 26) throw FileNotFoundException()
    val complete = File(ctx.cacheDir, "chat-preview-v1/$name")
    val partial = File(complete.path + ".part")
    val input = try { RandomAccessFile(partial, "r") } catch (_: FileNotFoundException) {
      return ParcelFileDescriptor.open(complete, ParcelFileDescriptor.MODE_READ_ONLY)
    }
    val thread = HandlerThread("PreviewReader").apply { start() }
    val reader = object : ProxyFileDescriptorCallback() {
      override fun onGetSize() = total
      override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
        if (offset >= total) return 0
        val deadline = SystemClock.elapsedRealtime() + 30000
        while (offset >= input.length()) {
          if (!partial.exists() || SystemClock.elapsedRealtime() >= deadline) {
            if (offset < input.length()) break
            throw ErrnoException("read", OsConstants.EIO)
          }
          SystemClock.sleep(25)
        }
        input.seek(offset)
        return input.read(data, 0, size).coerceAtLeast(0)
      }
      override fun onRelease() {
        thread.quitSafely()
        input.close()
      }
    }
    try {
      return ctx.getSystemService(StorageManager::class.java).openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, reader, Handler(thread.looper))
    } catch (e: Exception) {
      reader.onRelease()
      throw e
    }
  }
}
