package com.teambin.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class NotificationAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val notificationId = intent.getStringExtra(NotificationBridge.EXTRA_NOTIFICATION_ID) ?: return
    val groupKey = intent.getStringExtra("group_key") ?: "calendar_meeting"
    val title = intent.getStringExtra("title") ?: "TeamBin"
    val body = intent.getStringExtra("body") ?: ""
    val importance = intent.getStringExtra("importance") ?: "high"
    val payloadJson = intent.getStringExtra("payload_json") ?: "{}"

    NotificationBridge.showNotification(
      context = context,
      notificationId = notificationId,
      groupKey = groupKey,
      title = title,
      body = body,
      importance = importance,
      payloadJson = payloadJson,
    )
  }
}
