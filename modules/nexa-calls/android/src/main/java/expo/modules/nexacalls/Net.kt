package expo.modules.nexacalls

import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Prévenir le serveur sans démarrer l'app, avec un jeton signé reçu dans la notification
 * (`src/lib/receipts.ts` côté serveur). Bloquant : jamais sur le fil principal.
 */
internal fun postJson(url: String, body: JSONObject) {
  try {
    val c = URL(url).openConnection() as HttpURLConnection
    c.requestMethod = "POST"
    c.connectTimeout = 6000
    c.readTimeout = 6000
    c.doOutput = true
    c.setRequestProperty("Content-Type", "application/json")
    c.outputStream.use { it.write(body.toString().toByteArray()) }
    if (c.responseCode !in 200..299) Log.w(CallRinger.TAG, "serveur : réponse ${c.responseCode}")
    c.disconnect()
  } catch (e: Exception) {
    Log.w(CallRinger.TAG, "serveur non prévenu", e)
  }
}
