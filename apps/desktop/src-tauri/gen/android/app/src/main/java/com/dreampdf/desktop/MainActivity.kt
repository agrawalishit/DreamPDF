package com.dreampdf.desktop

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  // The back button is DreamPDF's own: it closes whatever is on top (a sheet, a tool, the
  // open file), and with nothing open sends the app to the background, keeping open files.
  override val handleBackNavigation: Boolean = false
  private var web: WebView? = null

  // Files other apps asked us to open (WhatsApp, Files, Gmail: "Open with" or "Share").
  private val pending = mutableListOf<String>()

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    webView.addJavascriptInterface(Bridge(), "DreamPdfAndroid")
  }

  /** What the page can ask of the Android side. */
  inner class Bridge {
    /** The content:// links waiting to be opened, as a JSON array; each is handed out once. */
    @JavascriptInterface
    fun takeLinks(): String = synchronized(pending) {
      val out = org.json.JSONArray(pending).toString()
      pending.clear()
      out
    }
  }

  /** Note the files an intent carries: "Open with" (VIEW) or "Share" (SEND / SEND_MULTIPLE). */
  private fun collect(intent: Intent?) {
    if (intent == null) return
    val links = mutableListOf<Uri>()
    when (intent.action) {
      Intent.ACTION_VIEW -> intent.data?.let { links.add(it) }
      Intent.ACTION_SEND -> {
        @Suppress("DEPRECATION")
        (intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let { links.add(it) }
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        @Suppress("DEPRECATION")
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { links.addAll(it) }
      }
    }
    val usable = links.filter { it.scheme == "content" }.map { it.toString() }
    if (usable.isEmpty()) return
    synchronized(pending) { pending.addAll(usable) }
    // The same intent must not open the file again (e.g. after the activity is recreated).
    intent.action = null
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    collect(intent)
    // DreamPDF is already running: tell the page there's something to open.
    web?.evaluateJavascript("window.__dreampdfIntent && window.__dreampdfIntent()", null)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Light status bar icons, on the dark band the app paints under them.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    collect(intent)
    // Keep the app clear of the status bar, the navigation bar and the keyboard: the
    // web page itself can't reliably tell where they are.
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#0b1120"))
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val w = web
        if (w == null) {
          moveTaskToBack(true)
          return
        }
        w.evaluateJavascript("(window.__dreampdfBack ? window.__dreampdfBack() : false)") { handled ->
          if (handled != "true") moveTaskToBack(true)
        }
      }
    })
  }
}
