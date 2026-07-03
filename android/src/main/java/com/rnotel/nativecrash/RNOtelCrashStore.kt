package com.rnotel.nativecrash

import android.content.Context
import java.io.File
import java.security.SecureRandom

/**
 * On-disk store for native crash records. One JSON file per crash under
 * `filesDir/rn-otel-crashes/`, so a crash mid-write corrupts at most one record.
 * The JS side (installNativeCrashInstrumentation) drains these on the next launch.
 */
internal object RNOtelCrashStore {
  private const val DIR = "rn-otel-crashes"
  private val random = SecureRandom()

  private fun dir(context: Context): File =
    File(context.filesDir, DIR).apply { if (!exists()) mkdirs() }

  /** Lowercase hex string of [byteCount] random bytes — matches src/core/ids.ts widths. */
  fun hex(byteCount: Int): String {
    val bytes = ByteArray(byteCount)
    random.nextBytes(bytes)
    val sb = StringBuilder(byteCount * 2)
    for (b in bytes) sb.append("%02x".format(b))
    return sb.toString()
  }

  /** Best-effort write; called from the uncaught-exception handler (JVM still alive). */
  fun write(context: Context, json: String) {
    try {
      File(dir(context), "${hex(8)}.json").writeText(json)
    } catch (_: Throwable) {
      // Best effort — never rethrow from the crash handler.
    }
  }

  /** Read and delete all pending crash records. Delete-on-read: the JS exporter's WAL owns retry. */
  fun consumeAll(context: Context): List<String> {
    val out = ArrayList<String>()
    try {
      val files = dir(context).listFiles { f -> f.isFile && f.name.endsWith(".json") }
        ?: return out
      for (f in files) {
        try {
          out.add(f.readText())
        } catch (_: Throwable) {
          // Skip unreadable file.
        } finally {
          f.delete()
        }
      }
    } catch (_: Throwable) {
      // Directory access failed — nothing to return.
    }
    return out
  }
}
