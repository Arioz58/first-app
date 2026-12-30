package expo.modules.nexacalls

import android.content.Intent
import androidx.core.app.RemoteInput
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import org.json.JSONObject
import java.util.UUID

/**
 * « Répondre » dans la notification, app fermée comprise : démarre le JavaScript SANS interface,
 * qui envoie avec la session de l'app (`lib/backgroundReply.ts`). Aucun droit d'écrire un message
 * ne voyage ainsi dans la notification, qui traverse les serveurs d'Expo et de Google.
 */
class ReplyService : HeadlessJsTaskService() {
  /** ⚠️ Jamais relancé par le système : la réponse, déjà envoyée, réapparaîtrait en notification. */
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    super.onStartCommand(intent, flags, startId)
    return START_NOT_STICKY
  }

  override fun onHeadlessJsTaskStart(taskId: Int) {
    // Prévenu de TOUTES les tâches, celle d'un appel comprise : elle n'est pas à nous.
    if (JsAwake.starting) return
    waiting.removeFirstOrNull()?.let { tasks[it] = taskId }
  }

  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val text = intent?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence(MessageNotifier.REPLY_TEXT)?.toString()?.trim()
    val data = intent?.getStringExtra(MessageNotifier.DATA)?.let { runCatching { JSONObject(it) }.getOrNull() }
    if (text.isNullOrEmpty() || data == null) {
      stopSelf()
      return null
    }
    val replyId = intent.getStringExtra(MessageNotifier.REPLY_ID) ?: UUID.randomUUID().toString()
    MessageNotifier.showReply(this, data, text)
    waiting.addLast(replyId)
    val args = Arguments.createMap().apply {
      putString("conversationId", data.optString("conversationId"))
      putString("text", text)
      putString("replyId", replyId)
    }
    return HeadlessJsTaskConfig("NexaReply", args, 45_000, true)
  }

  companion object {
    // Fil principal seulement.
    private val waiting = ArrayDeque<String>()
    private val tasks = HashMap<String, Int>()

    /**
     * Réponse traitée : ferme la tâche, donc le service.
     *
     * ⚠️ React Native devrait le faire seul, et ne le fait pas quand il a démarré sans interface
     * (mesuré le 30/12) : le service restait ouvert et empêchait le téléphone de dormir.
     */
    fun finish(context: ReactContext, replyId: String) = UiThreadUtil.runOnUiThread {
      tasks.remove(replyId)?.let { HeadlessJsTaskContext.getInstance(context).finishTask(it) }
    }
  }
}
