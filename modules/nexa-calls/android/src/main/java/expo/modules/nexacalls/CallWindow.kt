package expo.modules.nexacalls

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * L'app par-dessus le verrouillage, le temps d'un appel décroché.
 *
 * ⚠️ CONFIDENTIALITÉ : ce droit vaut pour TOUTE l'app. Un cache opaque la recouvre donc jusqu'à
 * ce que l'écran d'appel soit réellement dessiné (`ready`), et le droit est retiré dès que
 * l'appel finit ou est réduit (`leave`) : l'app repasse alors derrière le verrouillage. Sans
 * cela, décrocher sur un téléphone verrouillé donnerait accès aux conversations.
 */
object CallWindow {
  private var main: WeakReference<Activity>? = null
  private var cover: View? = null
  private val ui = Handler(Looper.getMainLooper())
  private val giveUp = Runnable { leaveNow() }
  private val revoke = Runnable { main?.get()?.let { over(it, false) } }

  /**
   * L'appel auquel on vient de répondre, jusqu'à ce que son écran soit dessiné.
   *
   * ⚠️ Gardé ICI, jamais dans l'intention qui ouvre l'app : quand Android recrée une app qu'il
   * avait tuée, il lui rend son intention d'ORIGINE (on décrochait un ancien appel) et la nôtre se
   * perd le plus souvent (on ne décrochait rien). Les deux constatés le 30/12.
   */
  @Volatile private var answering: CallInfo? = null

  /** ⚠️ Retire d'office le droit donné par le manifeste : seul un appel décroché le rend. */
  fun attach(activity: Activity) {
    main = WeakReference(activity)
    if (answering != null) prepare() else over(activity, false)
  }

  fun detach(activity: Activity) {
    if (main?.get() === activity) { main = null; cover = null }
  }

  /** Fil principal. */
  fun prepare() {
    val activity = main?.get() ?: return
    ui.removeCallbacks(revoke)
    over(activity, true)
    if (isLocked(activity)) hide(activity)
    // Verrouillé, l'écran s'éteint en quelques secondes : pas pendant que l'app démarre. ⚠️ Sans effet
    // sous une demande d'autorisation (micro, caméra) : il s'éteint si elle reste sans réponse ~8 s.
    activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    // L'app n'a jamais montré l'appel (session expirée, plantage…) : on rend le verrouillage.
    ui.removeCallbacks(giveUp)
    ui.postDelayed(giveUp, 20_000)
  }

  /** « Répondre » : l'app s'ouvre par-dessus le verrouillage, le JavaScript décroche. */
  fun answer(from: Activity, call: CallInfo) {
    answering = call
    // ⚠️ AVANT `startActivity` : une app déjà ouverte derrière le verrouillage n'est ramenée
    // devant que si elle a déjà le droit de s'afficher par-dessus.
    prepare()
    NexaCallsModule.answered(call)
    from.startActivity(
      from.packageManager.getLaunchIntentForPackage(from.packageName)!!
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    )
    CallRinger.stop(from, call.callId)
  }

  fun ready() = ui.post {
    answering = null
    Log.i(CallRinger.TAG, "écran d'appel dessiné")
    ui.removeCallbacks(giveUp)
    main?.get()?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    removeCover()
  }

  /** [ended] : l'appel est fini (et non réduit), on l'écrit sur le cache. */
  fun leave(ended: Boolean) = ui.post { leaveNow(ended) }

  /**
   * ⚠️ Téléphone verrouillé : le cache d'ABORD, et il RESTE jusqu'au déverrouillage (`resumed`).
   * Retirer seulement le droit d'affichage laissait la liste des conversations à l'écran, appel
   * fini et téléphone verrouillé (constaté le 30/12). D'où aussi `moveTaskToBack`.
   */
  private fun leaveNow(ended: Boolean = false) {
    ui.removeCallbacks(giveUp)
    answering = null
    val activity = main?.get() ?: return
    activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    if (!isLocked(activity)) {
      over(activity, false)
      removeCover()
      return
    }
    hide(activity, if (ended) activity.getString(R.string.nexa_call_ended) else null)
    // ⚠️ L'app part d'ABORD derrière, le droit est retiré ENSUITE : dans l'autre ordre, Android
    // attendait 5 s avant de rendre le verrouillage (mesuré le 30/12). Le cache couvre l'intervalle.
    activity.moveTaskToBack(true)
    ui.postDelayed(revoke, 700)
  }

  /** L'app revient à l'écran : le cache part si le téléphone est déverrouillé. */
  fun resumed(activity: Activity) {
    if (!isLocked(activity)) removeCover()
  }

  private fun isLocked(activity: Activity) =
    (activity.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked

  private fun hide(activity: Activity, label: String? = null) {
    if (cover != null) return
    cover = TextView(activity).apply {
      text = label
      textSize = 22f
      gravity = Gravity.CENTER
      setTextColor(0xFFFFFFFF.toInt())
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xFF2563EB.toInt(), 0xFF1E3A8A.toInt())
      )
      isClickable = true
      elevation = 1000f
    }
    (activity.window.decorView as ViewGroup).addView(cover, ViewGroup.LayoutParams(-1, -1))
  }

  private fun removeCover() {
    cover?.let { (it.parent as? ViewGroup)?.removeView(it) }
    cover = null
  }

  private fun over(activity: Activity, on: Boolean) {
    Log.i(CallRinger.TAG, "app par-dessus le verrouillage : $on")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      activity.setShowWhenLocked(on)
      activity.setTurnScreenOn(on)
    } else {
      @Suppress("DEPRECATION")
      val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      if (on) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
    }
  }
}
