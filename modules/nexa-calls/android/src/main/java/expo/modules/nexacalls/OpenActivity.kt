package expo.modules.nexacalls

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Notification touchée : retient ce qu'il faut ouvrir, puis lance l'app. Rien ne s'affiche.
 *
 * ⚠️ Pas directement l'app avec ces données : Android rend à une app recréée son intention
 * d'ORIGINE, et rouvrirait une ancienne conversation (même piège que pour les appels).
 */
class OpenActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) {
      intent.getStringExtra(MessageNotifier.DATA)?.let { NexaCallsModule.opened(it) }
      packageManager.getLaunchIntentForPackage(packageName)?.let {
        startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
      }
    }
    finish()
  }
}
