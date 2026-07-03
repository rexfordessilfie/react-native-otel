package com.rnotel.nativecrash

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri

/**
 * No-op ContentProvider used purely for auto-initialization. The manifest merger
 * folds it into the host app; its onCreate() runs during Application startup,
 * before React initializes, which is early enough to catch subsequent crashes
 * without requiring any change to the app's MainApplication.
 */
class RNOtelCrashInitProvider : ContentProvider() {
  override fun onCreate(): Boolean {
    val ctx = context?.applicationContext ?: return false
    RNOtelCrashHandler.install(ctx)
    return true
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?
  ): Cursor? = null

  override fun getType(uri: Uri): String? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?
  ): Int = 0
}
