package com.teambin.desktop

import android.content.Intent
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    NotificationBridge.ensureChannels(this)
    NotificationBridge.requestPermissionOnLaunchIfNeeded(this)
    captureOpenedNotification(intent)

    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars()
          or WindowInsetsCompat.Type.displayCutout()
          or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(SystemBarsBridge(), "TeamBinAndroid")
  }

  /**
   * Called by the web app (src/lib/platform.ts) whenever its theme changes, so
   * the status and navigation bars match it instead of the system theme.
   */
  inner class SystemBarsBridge {
    @JavascriptInterface
    fun setTheme(theme: String) {
      val dark = theme == "dark"
      runOnUiThread { applySystemBarsTheme(dark) }
    }
  }

  private fun applySystemBarsTheme(dark: Boolean) {
    // The bars are transparent (edge to edge); the window background shows
    // through the inset padding behind them.
    val color = ContextCompat.getColor(
      this,
      if (dark) R.color.teambin_bg_dark else R.color.teambin_bg_light,
    )
    window.setBackgroundDrawable(ColorDrawable(color))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureOpenedNotification(intent)
  }

  private fun captureOpenedNotification(intent: Intent?) {
    val openedId = intent?.getStringExtra(NotificationBridge.EXTRA_NOTIFICATION_ID)
    NotificationBridge.setPendingOpenedNotificationId(openedId)
  }
}
