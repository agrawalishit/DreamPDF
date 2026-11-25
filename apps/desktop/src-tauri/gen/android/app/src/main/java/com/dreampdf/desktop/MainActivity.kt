package com.dreampdf.desktop

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.view.View
import android.view.WindowManager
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

    /**
     * Android's document picker (ACTION_OPEN_DOCUMENT). Unlike the dialog plugin's
     * GET_CONTENT, its links can be kept for good (`keep`), so Recent can reopen them after
     * a restart. Answers through `window.__dreampdfPicked(json array of links)`.
     */
    @JavascriptInterface
    fun pickDocuments() {
      runOnUiThread {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "*/*"
          putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"))
          putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        try {
          launchActivityForResult(intent) { result ->
            val links = mutableListOf<Uri>()
            val data = result?.data
            if (result?.resultCode == RESULT_OK && data != null) {
              val clip = data.clipData
              if (clip != null) for (i in 0 until clip.itemCount) links.add(clip.getItemAt(i).uri)
              else data.data?.let { links.add(it) }
            }
            links.forEach { keepLink(it) }
            val json = org.json.JSONArray(links.map { it.toString() }).toString()
            web?.evaluateJavascript("window.__dreampdfPicked && window.__dreampdfPicked($json)", null)
          }
        } catch (e: Exception) {
          web?.evaluateJavascript("window.__dreampdfPicked && window.__dreampdfPicked([])", null)
        }
      }
    }

    /**
     * Android's share sheet for a file DreamPDF prepared in its cache (`share_prepare` in Rust).
     * The receiving app gets read access to that one file through the FileProvider.
     * Returns false if the file couldn't be offered.
     */
    @JavascriptInterface
    fun shareFile(path: String, mime: String, title: String): Boolean {
      return try {
        val file = java.io.File(path)
        val uri = androidx.core.content.FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
        val send = Intent(Intent.ACTION_SEND).apply {
          type = mime
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_TITLE, file.name)
          clipData = android.content.ClipData.newRawUri(file.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runOnUiThread { startActivity(Intent.createChooser(send, title)) }
        true
      } catch (e: Exception) {
        false
      }
    }

    /** Keep the screen on (reading) or let it sleep again. */
    @JavascriptInterface
    fun keepAwake(on: Boolean) {
      runOnUiThread {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }

    /** Try to keep lasting access to a link (e.g. one "Save a copy" made); true if it's kept. */
    @JavascriptInterface
    fun keep(link: String): Boolean {
      keepLink(Uri.parse(link))
      return isKept(link)
    }

    /** Whether DreamPDF holds lasting access to a link (it survives restarts). */
    @JavascriptInterface
    fun isKept(link: String): Boolean {
      val uri = Uri.parse(link)
      return contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
    }

    /** Give up lasting access to a link (removed from Recent); Android caps how many are kept. */
    @JavascriptInterface
    fun release(link: String) {
      val uri = Uri.parse(link)
      val held = contentResolver.persistedUriPermissions.firstOrNull { it.uri == uri } ?: return
      var flags = 0
      if (held.isReadPermission) flags = flags or Intent.FLAG_GRANT_READ_URI_PERMISSION
      if (held.isWritePermission) flags = flags or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      try {
        contentResolver.releasePersistableUriPermission(uri, flags)
      } catch (_: Exception) {
      }
    }
  }

  /**
   * Keep access to a link across restarts where Android allows it: read and write if both were
   * granted, else read only. Links from WhatsApp, Gmail or My Files' "Open with" usually can't
   * be kept; Android lets DreamPDF read them only while it keeps running.
   */
  private fun keepLink(uri: Uri) {
    val rw = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    for (flags in intArrayOf(rw, Intent.FLAG_GRANT_READ_URI_PERMISSION)) {
      try {
        contentResolver.takePersistableUriPermission(uri, flags)
        return
      } catch (_: Exception) {
      }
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
    val content = links.filter { it.scheme == "content" }
    if ((intent.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) content.forEach { keepLink(it) }
    val usable = content.map { it.toString() }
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
