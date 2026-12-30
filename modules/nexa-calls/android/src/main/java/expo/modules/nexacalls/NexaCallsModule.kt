package expo.modules.nexacalls

import android.content.Context
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

/** Pont vers le JavaScript (`modules/nexa-calls/index.ts`). */
class NexaCallsModule : Module() {
  private val context: Context?
    get() = appContext.reactContext?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("NexaCalls")
    Events("answer", "hangup")

    OnCreate { instance = WeakReference(this@NexaCallsModule) }
    OnDestroy { if (instance?.get() === this@NexaCallsModule) instance = null }

    /** L'appel décroché avant que le JavaScript n'écoute (app fermée). Rendu UNE fois. */
    Function("takeAnswer") { pending?.let { c -> pending = null; describe(c) } }
    Function("ready") { CallWindow.ready(); Unit }
    Function("leaveLockScreen") { CallWindow.leave(); Unit }
    Function("stopRinging") { callId: String -> context?.let { CallRinger.stop(it, callId) }; Unit }
    Function("startOngoing") { name: String, video: Boolean -> 
      (appContext.reactContext as? ReactContext)?.let { JsAwake.start(it) }
      context?.let { OngoingCallService.start(it, name, video) }
      Unit
    }
    Function("stopOngoing") { JsAwake.stop(); context?.let { OngoingCallService.stop(it) }; Unit }
  }

  companion object {
    private var instance: WeakReference<NexaCallsModule>? = null
    @Volatile private var pending: CallInfo? = null

    fun emit(event: String) {
      runCatching { instance?.get()?.sendEvent(event) }
    }

    fun answered(call: CallInfo) {
      pending = call
      emit("answer")
    }

    private fun describe(c: CallInfo) = mapOf(
      "callId" to c.callId, "callerId" to c.callerId, "name" to c.name, "photoUrl" to c.photoUrl, "video" to c.video
    )
  }
}
