package expo.modules.nexacalls

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

/**
 * Tient le JavaScript éveillé pendant un appel, écran éteint compris.
 *
 * ⚠️ React Native suspend `setTimeout` dès que l'app n'est plus visible, et `fetch` en dépend pour
 * RENDRE sa réponse : la première requête partie écran éteint n'aboutissait jamais, le signal de
 * vie cessait et le serveur clôturait l'appel au bout d'une minute (mesuré le 30/12). Une « tâche
 * sans interface » ouverte est le moyen prévu par React Native pour l'éviter.
 */
object JsAwake {
  /** Même nom dans `modules/nexa-calls/index.ts`. */
  private const val TASK = "NexaCall"
  /** Vrai pendant notre propre `startTask` (voir `ReplyService.onHeadlessJsTaskStart`). */
  var starting = false
    private set
  private var running: Pair<HeadlessJsTaskContext, Int>? = null

  private val release = Runnable {
    running?.let { (tasks, id) -> tasks.finishTask(id) }
    running = null
  }

  fun start(context: ReactContext) = UiThreadUtil.runOnUiThread {
    UiThreadUtil.removeOnUiThread(release)
    if (running != null) return@runOnUiThread
    starting = true
    try {
      val tasks = HeadlessJsTaskContext.getInstance(context)
      // Durée 0 = sans limite ; autorisée app à l'écran.
      running = tasks to tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    } catch (e: Exception) {
      Log.w(CallRinger.TAG, "JavaScript non maintenu", e)
    } finally {
      starting = false
    }
  }

  /** ⚠️ Pas tout de suite : le raccroché doit encore partir vers le serveur. */
  fun stop() {
    UiThreadUtil.removeOnUiThread(release)
    UiThreadUtil.runOnUiThread(release, 10_000)
  }
}
