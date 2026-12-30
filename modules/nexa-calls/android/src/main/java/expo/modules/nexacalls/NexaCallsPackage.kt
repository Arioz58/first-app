package expo.modules.nexacalls

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * ⚠️ CE FICHIER DOIT FINIR PAR « Package.kt » : Expo cherche cette classe par le NOM DU FICHIER.
 * Rangée ailleurs, elle est ignorée sans un mot, et l'app reste affichable par-dessus le
 * verrouillage (droit donné par le manifeste), conversations comprises. Constaté le 30/12.
 */
class NexaCallsPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context) = listOf(
    object : ReactActivityLifecycleListener {
      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) = CallWindow.attach(activity)

      override fun onResume(activity: Activity) = CallWindow.resumed(activity)

      override fun onDestroy(activity: Activity) = CallWindow.detach(activity)
    }
  )
}
