package com.rnotel.nativecrash

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray

/**
 * Read side of the native crash bridge. Legacy bridge module (works on old and
 * new arch via interop). JS calls consumePendingCrashes() once after otel.init().
 */
class RNOtelNativeCrashModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = NAME

  @ReactMethod
  fun consumePendingCrashes(promise: Promise) {
    try {
      val records = RNOtelCrashStore.consumeAll(reactContext)
      val array: WritableArray = Arguments.createArray()
      for (record in records) array.pushString(record)
      promise.resolve(array)
    } catch (t: Throwable) {
      promise.reject("RNOtelNativeCrash", t)
    }
  }

  /**
   * Testing utility: raise an uncaught exception on a fresh thread so it reaches
   * the default uncaught-exception handler (not RN's native-module call wrapper),
   * exercising the capture path end-to-end. For development/testing only.
   */
  @ReactMethod
  fun crashNow() {
    Thread { throw RuntimeException("react-native-otel test native crash") }.start()
  }

  companion object {
    const val NAME = "RNOtelNativeCrash"
  }
}
