package com.kalenwallin.mysleep.usage

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageEventsQuery
import android.app.usage.UsageStatsManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Screen, lock and power events only. App names never leave this class. */
private val types = intArrayOf(
  UsageEvents.Event.SCREEN_INTERACTIVE,
  UsageEvents.Event.SCREEN_NON_INTERACTIVE,
  UsageEvents.Event.KEYGUARD_SHOWN,
  UsageEvents.Event.KEYGUARD_HIDDEN,
  UsageEvents.Event.DEVICE_SHUTDOWN,
  UsageEvents.Event.DEVICE_STARTUP
)

class PhoneUsageModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("PhoneUsage")

    Function("hasAccess") { hasAccess() }

    Function("openSettings") {
      val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      // Some phones open MySleep's own switch. The rest only accept the full list.
      try {
        context.startActivity(Intent(intent).setData(Uri.parse("package:" + context.packageName)))
      } catch (_: ActivityNotFoundException) {
        context.startActivity(intent)
      }
    }

    /** [time in ms, event type] pairs since a time, oldest first. */
    AsyncFunction("events") { since: Double -> events(since.toLong()) }
  }

  private fun hasAccess(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val op = AppOpsManager.OPSTR_GET_USAGE_STATS
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ops.unsafeCheckOpNoThrow(op, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      ops.checkOpNoThrow(op, Process.myUid(), context.packageName)
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  private fun events(since: Long): List<List<Double>> {
    val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val now = System.currentTimeMillis()
    val found = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      manager.queryEvents(UsageEventsQuery.Builder(since, now).setEventTypes(*types).build())
    } else {
      manager.queryEvents(since, now)
    }
    val out = mutableListOf<List<Double>>()
    val event = UsageEvents.Event()
    while (found != null && found.getNextEvent(event)) {
      if (event.eventType in types) {
        out.add(listOf(event.timeStamp.toDouble(), event.eventType.toDouble()))
      }
    }
    return out
  }
}
