package expo.modules.nexacalls

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

/**
 * Réception des notifications Firebase (30/12/2026).
 *
 * Un appel arrive en message de DONNÉES seules (ni titre ni texte) : c'est la seule forme que
 * le système remet à notre code quand l'app est fermée. Avec un titre, il afficherait lui-même
 * une notification ordinaire, sans sonnerie ni écran d'appel.
 *
 * Les autres notifications arrivent de la même façon (`src/lib/push.ts`) : `MessageNotifier` les
 * affiche et accuse réception. Ce qui n'est pas à nous est rendu à expo-notifications.
 */
class CallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // Expo range les données de l'app en JSON sous la clé `body`.
    val data = remoteMessage.data["body"]?.let { runCatching { JSONObject(it) }.getOrNull() }
    when (data?.optString("type")) {
      "call_ring" -> CallInfo.from(data)?.let {
        val late = (System.currentTimeMillis() - remoteMessage.sentTime).coerceIn(0, 45_000)
        CallRinger.ring(this, it, 60_000 - late)
      }
      "call_stop" -> CallRinger.stop(this, data.optString("callId"))
      else ->
        if (data != null && (data.has("title") || data.has("receiptUrl")))
          MessageNotifier.receive(this, data, remoteMessage.sentTime.takeIf { it > 0 } ?: System.currentTimeMillis())
        else super.onMessageReceived(remoteMessage)
    }
  }
}
