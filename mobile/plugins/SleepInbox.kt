package com.kalenwallin.mysleep

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import java.io.File
import java.security.MessageDigest
import org.json.JSONObject

// Write-only. The caller supplies an open descriptor so no shared storage or large Binder message is needed.
class SleepInbox : ContentProvider() {
    override fun onCreate() = true

    @Suppress("DEPRECATION")
    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        val ctx = checkNotNull(context)
        val sender = "com.withings.wiscale2.mysleep"
        if (method != "deliver" || callingPackage != sender) throw SecurityException()
        val cert = ctx.packageManager.getPackageInfo(sender, PackageManager.GET_SIGNATURES).signatures!!.single()
        val sha = MessageDigest.getInstance("SHA-256")
        val expected = "088134c48c34c6ec08d653c9e27d845dd5656e1ec4f8fa6134a1560033621cf0"
        if (sha.digest(cert.toByteArray()).hex() != expected) throw SecurityException()
        val fd = requireNotNull(extras?.getParcelable<ParcelFileDescriptor>("file"))
        val bytes = ParcelFileDescriptor.AutoCloseInputStream(fd).use { input ->
            require(fd.statSize in 1L..4194304L)
            input.readBytes()
        }
        val series = JSONObject(String(bytes, Charsets.UTF_8)).getJSONArray("series")
        require(series.length() in 1..12000)
        val dir = File(ctx.filesDir, "withings")
        check(dir.isDirectory || dir.mkdirs() || dir.isDirectory)
        val dest = File(dir, sha.digest(bytes).hex() + ".json")
        val tmp = File.createTempFile("incoming", ".tmp", dir)
        try {
            tmp.outputStream().use { it.write(bytes); it.fd.sync() }
            check(tmp.renameTo(dest))
        } finally { tmp.delete() }
        return Bundle().apply { putBoolean("saved", true) }
    }

    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, order: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
}
