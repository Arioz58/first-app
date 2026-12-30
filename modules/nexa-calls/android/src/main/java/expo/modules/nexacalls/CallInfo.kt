package expo.modules.nexacalls

import android.content.Intent
import android.os.Bundle
import org.json.JSONObject

/** Ce qu'il faut savoir d'un appel pour le faire sonner, sans que le JavaScript tourne. */
data class CallInfo(
  val callId: String,
  val callerId: String,
  val name: String,
  val photoUrl: String?,
  val video: Boolean,
  val declineUrl: String?,
  val declineToken: String?
) {
  fun toBundle() = Bundle().apply {
    putString("callId", callId)
    putString("callerId", callerId)
    putString("name", name)
    putString("photoUrl", photoUrl)
    putBoolean("video", video)
    putString("declineUrl", declineUrl)
    putString("declineToken", declineToken)
  }

  fun putIn(intent: Intent): Intent = intent.putExtra(EXTRA, toBundle())

  companion object {
    const val EXTRA = "nexa_call"

    fun from(o: JSONObject): CallInfo? {
      val id = o.optString("callId")
      if (id.isEmpty()) return null
      fun opt(key: String) = o.optString(key).takeIf { it.isNotEmpty() && it != "null" }
      return CallInfo(
        id, o.optString("callerId"), opt("callerName") ?: "Nexa", opt("photoUrl"),
        o.optString("callType") == "video", opt("declineUrl"), opt("declineToken")
      )
    }

    fun from(intent: Intent?): CallInfo? {
      val b = intent?.getBundleExtra(EXTRA) ?: return null
      val id = b.getString("callId") ?: return null
      return CallInfo(
        id, b.getString("callerId") ?: "", b.getString("name") ?: "Nexa", b.getString("photoUrl"),
        b.getBoolean("video"), b.getString("declineUrl"), b.getString("declineToken")
      )
    }
  }
}
