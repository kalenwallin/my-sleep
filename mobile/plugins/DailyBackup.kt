package com.kalenwallin.mysleep

import android.app.backup.BackupAgent
import android.app.backup.BackupDataInput
import android.app.backup.BackupDataOutput
import android.app.backup.BackupManager
import android.os.ParcelFileDescriptor
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Sends saved nights, settings and undelivered Withings files to the phone's Google backup.
 *
 * This is a key/value agent because Android runs those at least daily. Its file backup can wait a
 * week between runs. Android allows 5 MB, so the files are sent as one zip.
 */
class DailyBackup : BackupAgent() {
    private fun files() = (listOf(File(filesDir, "sleep.json")) +
        File(filesDir, "withings").listFiles().orEmpty().filter { it.extension == "json" }.sorted())
        .filter { it.exists() }

    override fun onBackup(old: ParcelFileDescriptor?, data: BackupDataOutput, new: ParcelFileDescriptor) {
        // Queue the next pass now, so backups continue even if the app is never opened.
        BackupManager(this).dataChanged()
        // Only upload when Android can encrypt the data with the screen lock.
        if (data.transportFlags and FLAG_CLIENT_SIDE_ENCRYPTION_ENABLED == 0) return
        val files = files()
        if (files.isEmpty()) return
        val packed = ByteArrayOutputStream().also { out ->
            ZipOutputStream(out).use { zip ->
                for (file in files) {
                    // A fixed time keeps the zip identical while the files are.
                    zip.putNextEntry(ZipEntry(file.relativeTo(dataDir).path).apply { time = 0 })
                    file.inputStream().use { it.copyTo(zip) }
                    zip.closeEntry()
                }
            }
        }.toByteArray()
        val hash = sha(packed)
        val last = old?.let { FileInputStream(it.fileDescriptor).readBytes() }
        if (last == null || !last.contentEquals(hash)) {
            data.writeEntityHeader(KEY, packed.size)
            data.writeEntityData(packed, packed.size)
        }
        FileOutputStream(new.fileDescriptor).write(hash)
    }

    override fun onRestore(data: BackupDataInput, appVersionCode: Int, new: ParcelFileDescriptor) {
        while (data.readNextHeader()) {
            if (data.key != KEY) { data.skipEntityData(); continue }
            val packed = ByteArray(data.dataSize)
            var read = 0
            while (read < packed.size) {
                val n = data.readEntityData(packed, read, packed.size - read)
                check(n > 0) { "Backup ended early" }
                read += n
            }
            ZipInputStream(packed.inputStream()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val file = File(dataDir, entry.name)
                    check(file.canonicalPath.startsWith(dataDir.canonicalPath + "/"))
                    file.parentFile!!.mkdirs()
                    file.outputStream().use { zip.copyTo(it) }
                }
            }
            FileOutputStream(new.fileDescriptor).write(sha(packed))
        }
    }

    private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
    private companion object { const val KEY = "files" }
}
