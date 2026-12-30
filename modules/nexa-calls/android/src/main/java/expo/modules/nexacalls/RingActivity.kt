package expo.modules.nexacalls

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Space
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * Écran d'appel plein écran, affiché PAR-DESSUS le verrouillage.
 *
 * Dessiné en natif et non en React : sur un petit téléphone, l'app met plusieurs secondes à
 * démarrer, et rien d'elle ne doit se voir tant que le téléphone est verrouillé.
 */
class RingActivity : Activity() {
  private var avatar: FrameLayout? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    show(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    show(intent)
  }

  private fun show(intent: Intent) {
    val c = CallInfo.from(intent)
    // L'appel a cessé de sonner entre la notification et l'ouverture : rien à montrer.
    if (c == null || CallRinger.current?.callId != c.callId) {
      finishAndRemoveTask()
      return
    }
    CallRinger.screen = WeakReference(this)
    // Bouton « Répondre » de la notification : rien à afficher, on décroche.
    if (intent.getBooleanExtra(ANSWER, false)) {
      CallWindow.answer(this, c)
      return
    }
    setContentView(build(c))
  }

  /** Photo arrivée en retard. ⚠️ Elle SEULE change : tout redessiner avalait un appui en cours. */
  fun refresh() {
    val picture = CallRinger.photo ?: return
    avatar?.let {
      it.removeAllViews()
      it.addView(ImageView(this).apply { setImageBitmap(picture) }, FrameLayout.LayoutParams(-1, -1))
    }
  }

  override fun onDestroy() {
    if (CallRinger.screen?.get() === this) CallRinger.screen = null
    super.onDestroy()
  }

  // « Retour » ne répond ni ne refuse : la notification continue de sonner.
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    moveTaskToBack(true)
  }

  private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

  private fun text(value: String, size: Float, alpha: Int = 255, bold: Boolean = false) = TextView(this).apply {
    text = value
    textSize = size
    gravity = Gravity.CENTER
    maxLines = 2
    setTextColor(Color.argb(alpha, 255, 255, 255))
    if (bold) typeface = Typeface.DEFAULT_BOLD
  }

  private fun circle(color: Int) = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }

  private fun build(c: CallInfo): View {
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(32), dp(112), dp(32), dp(88))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xFF2563EB.toInt(), 0xFF1E3A8A.toInt())
      )
    }
    root.addView(text(getString(if (c.video) R.string.nexa_call_video else R.string.nexa_call_audio), 16f, 200))
    root.addView(Space(this), LinearLayout.LayoutParams(1, dp(28)))

    val avatar = FrameLayout(this).apply { background = circle(0xFFEFF6FF.toInt()) }
    this.avatar = avatar
    val picture = CallRinger.photo
    if (picture != null) {
      avatar.addView(ImageView(this).apply { setImageBitmap(picture) }, FrameLayout.LayoutParams(-1, -1))
    } else {
      avatar.addView(
        text(c.name.trim().take(1).uppercase(), 48f, bold = true).apply { setTextColor(0xFF1E40AF.toInt()) },
        FrameLayout.LayoutParams(-1, -1)
      )
    }
    root.addView(avatar, LinearLayout.LayoutParams(dp(128), dp(128)))
    root.addView(Space(this), LinearLayout.LayoutParams(1, dp(24)))
    root.addView(text(c.name, 30f, bold = true))
    root.addView(Space(this), LinearLayout.LayoutParams(1, 0, 1f))

    val row = LinearLayout(this)
    row.addView(button(R.string.nexa_call_decline, 0xFFDC2626.toInt(), 135f) {
      CallRinger.decline(applicationContext, c)
    }, LinearLayout.LayoutParams(0, -2, 1f))
    row.addView(button(R.string.nexa_call_answer, 0xFF16A34A.toInt(), 0f) { CallWindow.answer(this, c) }, LinearLayout.LayoutParams(0, -2, 1f))
    root.addView(row, LinearLayout.LayoutParams(-1, -2))
    return root
  }

  private fun button(label: Int, color: Int, turn: Float, action: () -> Unit): View {
    val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL }
    val icon = ImageView(this).apply {
      setImageResource(R.drawable.nexa_call_phone)
      rotation = turn
      setPadding(dp(20), dp(20), dp(20), dp(20))
    }
    val disc = FrameLayout(this).apply {
      background = circle(color)
      contentDescription = getString(label)
      isClickable = true
      setOnClickListener { action() }
      addView(icon, FrameLayout.LayoutParams(-1, -1))
    }
    column.addView(disc, LinearLayout.LayoutParams(dp(72), dp(72)))
    column.addView(Space(this), LinearLayout.LayoutParams(1, dp(10)))
    column.addView(text(getString(label), 15f))
    return column
  }

  companion object {
    const val ANSWER = "nexa_answer"
  }
}
