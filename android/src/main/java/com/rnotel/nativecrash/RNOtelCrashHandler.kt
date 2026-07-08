package com.rnotel.nativecrash

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Installs a chained default uncaught-exception handler that serializes each
 * fatal JVM/Kotlin crash to disk in the shape the SDK's OTLP exporter can replay
 * (mirrors CrashSpanRecord in src/instrumentation/errors.ts). Runs on a live JVM,
 * so normal I/O is allowed. The previous handler is always re-invoked so RN's
 * redbox, other reporters, and the OS default still fire.
 *
 * NDK (C/C++ signal) crashes are NOT covered here — that requires POSIX signal
 * handling and is deferred.
 */
internal object RNOtelCrashHandler {
  @Volatile
  private var installed = false

  fun install(context: Context) {
    if (installed) return
    installed = true

    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      try {
        persist(context, thread, throwable)
      } catch (_: Throwable) {
        // Never let the bridge interfere with crash processing.
      } finally {
        previous?.uncaughtException(thread, throwable)
      }
    }
  }

  private fun persist(context: Context, thread: Thread, throwable: Throwable) {
    val type = throwable.javaClass.name
    val message = throwable.message ?: ""
    val stacktrace = formatStack(throwable)
    val now = System.currentTimeMillis()

    val attributes = JSONObject().apply {
      put("exception.type", type)
      put("exception.message", message)
      put("exception.stacktrace", stacktrace)
      put("crash.native", true)
      put("crash.is_fatal", true)
      put("crash.platform", "android")
      put("thread.name", thread.name)
    }

    val record = JSONObject().apply {
      put("traceId", RNOtelCrashStore.hex(16))
      put("spanId", RNOtelCrashStore.hex(8))
      put("name", "crash.native.$type")
      put("kind", "INTERNAL")
      put("startTimeMs", now)
      put("endTimeMs", now)
      put("attributes", attributes)
      put("events", JSONArray())
      put("links", JSONArray())
      put("droppedEventsCount", 0)
      put("status", "ERROR")
      put("statusMessage", message)
    }

    RNOtelCrashStore.write(context, record.toString())
  }

  private fun formatStack(throwable: Throwable): String {
    val sb = StringBuilder()
    var current: Throwable? = throwable
    var prefix = ""
    while (current != null) {
      sb.append(prefix).append(current.toString()).append('\n')
      for (el in current.stackTrace) {
        sb.append("  at ").append(el.toString()).append('\n')
      }
      current = current.cause
      prefix = "Caused by: "
    }
    return sb.toString()
  }
}
