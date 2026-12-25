package com.teambin.desktop

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationChannelGroup
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.graphics.BitmapFactory
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicReference

object NotificationBridge {
  const val CHANNEL_GROUP_ID = "teambin_alerts"
  const val CHANNEL_CALENDAR_MEETING = "teambin_calendar_meeting"
  const val CHANNEL_JIRA_STATUS = "teambin_jira_status"
  const val CHANNEL_GENERAL = "teambin_general"
  const val EXTRA_NOTIFICATION_ID = "teambin_notification_id"
  private const val REQUEST_CODE_POST_NOTIFICATIONS = 4102
  private const val PREFS_NAME = "teambin_notifications"
  private const val KEY_ASKED_PERMISSION = "asked_post_notifications"

  private val pendingOpenedId = AtomicReference<String?>(null)

  @JvmStatic
  fun setPendingOpenedNotificationId(notificationId: String?) {
    val trimmed = notificationId?.trim()
    if (!trimmed.isNullOrEmpty()) {
      pendingOpenedId.set(trimmed)
    }
  }

  @JvmStatic
  fun consumePendingOpenedNotificationId(): String? {
    return pendingOpenedId.getAndSet(null)
  }

  private fun channelIdForGroup(groupKey: String): String {
    return when (groupKey) {
      "calendar_meeting" -> CHANNEL_CALENDAR_MEETING
      "jira_status" -> CHANNEL_JIRA_STATUS
      else -> CHANNEL_GENERAL
    }
  }

  private fun androidGroupKey(groupKey: String): String {
    return "teambin_group_$groupKey"
  }

  private fun categoryLabel(groupKey: String): String {
    return when (groupKey) {
      "calendar_meeting" -> "Calendar Meetings"
      "jira_status" -> "Jira Status Changes"
      else -> "TeamBin"
    }
  }

  @JvmStatic
  fun ensureChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val group = NotificationChannelGroup(CHANNEL_GROUP_ID, "TeamBin Alerts")
    manager.createNotificationChannelGroup(group)

    val meetingChannel = NotificationChannel(
      CHANNEL_CALENDAR_MEETING,
      "Calendar Meetings",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Reminders before scheduled calendar meetings"
      this.group = CHANNEL_GROUP_ID
      enableVibration(true)
    }

    val jiraChannel = NotificationChannel(
      CHANNEL_JIRA_STATUS,
      "Jira Status Changes",
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
      description = "Notifications when Jira sync updates linked task statuses"
      this.group = CHANNEL_GROUP_ID
    }

    val generalChannel = NotificationChannel(
      CHANNEL_GENERAL,
      "General Alerts",
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
      description = "General TeamBin workspace notifications"
      this.group = CHANNEL_GROUP_ID
    }

    manager.createNotificationChannels(listOf(meetingChannel, jiraChannel, generalChannel))
  }

  @JvmStatic
  fun hasNotificationPermission(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        return false
      }
    }
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  @JvmStatic
  fun requestPermissionOnLaunchIfNeeded(activity: Activity) {
    ensureChannels(activity)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    if (hasNotificationPermission(activity)) return
    val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    if (prefs.getBoolean(KEY_ASKED_PERMISSION, false)) return
    prefs.edit().putBoolean(KEY_ASKED_PERMISSION, true).apply()
    ActivityCompat.requestPermissions(
      activity,
      arrayOf(Manifest.permission.POST_NOTIFICATIONS),
      REQUEST_CODE_POST_NOTIFICATIONS,
    )
  }

  @JvmStatic
  fun requestNotificationPermission(context: Context) {
    ensureChannels(context)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        if (context is Activity) {
          val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          val alreadyAsked = prefs.getBoolean(KEY_ASKED_PERMISSION, false)
          val canShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
          )
          if (alreadyAsked && !canShowRationale) {
            openAppNotificationSettings(context)
            return
          }
          prefs.edit().putBoolean(KEY_ASKED_PERMISSION, true).apply()
          context.runOnUiThread {
            ActivityCompat.requestPermissions(
              context,
              arrayOf(Manifest.permission.POST_NOTIFICATIONS),
              REQUEST_CODE_POST_NOTIFICATIONS,
            )
          }
          return
        }
        openAppNotificationSettings(context)
        return
      }
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      openAppNotificationSettings(context)
    }
  }

  private fun openAppNotificationSettings(context: Context) {
    val intent = Intent().apply {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        action = Settings.ACTION_APP_NOTIFICATION_SETTINGS
        putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      } else {
        action = Settings.ACTION_APPLICATION_DETAILS_SETTINGS
        data = android.net.Uri.fromParts("package", context.packageName, null)
      }
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(intent)
  }

  @JvmStatic
  fun openChannelSettings(context: Context, groupKey: String) {
    ensureChannels(context)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        putExtra(Settings.EXTRA_CHANNEL_ID, channelIdForGroup(groupKey))
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    } else {
      openAppNotificationSettings(context)
    }
  }

  @JvmStatic
  fun showNotification(
    context: Context,
    notificationId: String,
    groupKey: String,
    title: String,
    body: String,
    importance: String,
    @Suppress("UNUSED_PARAMETER") payloadJson: String,
  ) {
    ensureChannels(context)
    if (!hasNotificationPermission(context)) return

    val channelId = channelIdForGroup(groupKey)
    val androidGroup = androidGroupKey(groupKey)
    val category = when (groupKey) {
      "calendar_meeting" -> NotificationCompat.CATEGORY_EVENT
      "jira_status" -> NotificationCompat.CATEGORY_STATUS
      else -> NotificationCompat.CATEGORY_REMINDER
    }
    val priority = when (importance) {
      "high" -> NotificationCompat.PRIORITY_HIGH
      "low" -> NotificationCompat.PRIORITY_LOW
      else -> NotificationCompat.PRIORITY_DEFAULT
    }

    val openIntent = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
      putExtra(EXTRA_NOTIFICATION_ID, notificationId)
    }
    val tapFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val tapPendingIntent = PendingIntent.getActivity(
      context,
      notificationId.hashCode(),
      openIntent,
      tapFlags,
    )

    val displayBody = if (body.isNotBlank()) body else title
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(R.drawable.ic_notification)
      .setLargeIcon(BitmapFactory.decodeResource(context.resources, R.mipmap.ic_launcher))
      .setContentTitle(title)
      .setContentText(displayBody)
      .setStyle(NotificationCompat.BigTextStyle().bigText(displayBody))
      .setSubText(categoryLabel(groupKey))
      .setCategory(category)
      .setPriority(priority)
      .setGroup(androidGroup)
      .setAutoCancel(true)
      .setContentIntent(tapPendingIntent)

    val summaryBuilder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(R.drawable.ic_notification)
      .setLargeIcon(BitmapFactory.decodeResource(context.resources, R.mipmap.ic_launcher))
      .setContentTitle(categoryLabel(groupKey))
      .setContentText(title)
      .setGroup(androidGroup)
      .setGroupSummary(true)
      .setAutoCancel(true)

    val manager = NotificationManagerCompat.from(context)
    try {
      manager.notify(notificationId, 1, builder.build())
      manager.notify("summary_$groupKey", 2, summaryBuilder.build())
    } catch (_: SecurityException) {
      // Permission was revoked at runtime
    }
  }

  @JvmStatic
  fun cancelNotification(context: Context, notificationId: String) {
    val manager = NotificationManagerCompat.from(context)
    manager.cancel(notificationId, 1)
  }

  @JvmStatic
  fun scheduleAlarm(
    context: Context,
    notificationId: String,
    groupKey: String,
    title: String,
    body: String,
    importance: String,
    payloadJson: String,
    triggerAtEpochMs: Long,
  ) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = Intent(context, NotificationAlarmReceiver::class.java).apply {
      putExtra(EXTRA_NOTIFICATION_ID, notificationId)
      putExtra("group_key", groupKey)
      putExtra("title", title)
      putExtra("body", body)
      putExtra("importance", importance)
      putExtra("payload_json", payloadJson)
    }
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      notificationId.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && alarmManager.canScheduleExactAlarms()) {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtEpochMs, pendingIntent)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtEpochMs, pendingIntent)
      } else {
        alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtEpochMs, pendingIntent)
      }
    } catch (_: SecurityException) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtEpochMs, pendingIntent)
      }
    }
  }

  @JvmStatic
  fun cancelAlarm(context: Context, notificationId: String) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = Intent(context, NotificationAlarmReceiver::class.java)
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      notificationId.hashCode(),
      intent,
      PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
    ) ?: return
    alarmManager.cancel(pendingIntent)
    pendingIntent.cancel()
  }
}
