package expo.modules.nexacalls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Boutons des notifications d'appel qui n'ouvrent pas l'app : refuser, raccrocher. */
class CallActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      DECLINE -> CallInfo.from(intent)?.let { call ->
        val pending = goAsync()
        CallRinger.decline(context.applicationContext, call) { pending.finish() }
      }
      HANG_UP -> NexaCallsModule.emit("hangup")
    }
  }

  companion object {
    const val DECLINE = "expo.modules.nexacalls.DECLINE"
    const val HANG_UP = "expo.modules.nexacalls.HANG_UP"
  }
}
