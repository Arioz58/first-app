package expo.modules.nexacalls

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Tient l'appel en vie écran éteint ou app en arrière-plan.
 *
 * Sans service de premier plan, Android coupe le micro d'une app qu'on ne voit plus. Le
 * JavaScript, lui, est tenu éveillé par `JsAwake`.
 */
class OngoingCallService : Service() {
  private var wake: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val name = intent?.getStringExtra("name") ?: "Nexa"
    val video = intent?.getBooleanExtra("video", false) ?: false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, getString(R.string.nexa_call_channel_ongoing), NotificationManager.IMPORTANCE_LOW)
      )
    }
    val open = PendingIntent.getActivity(this, 4, packageManager.getLaunchIntentForPackage(packageName), CallRinger.FLAGS)
    val hangUp = PendingIntent.getBroadcast(
      this, 5, Intent(this, CallActionReceiver::class.java).setAction(CallActionReceiver.HANG_UP), CallRinger.FLAGS
    )
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(CallRinger.smallIcon(this))
      .setColor(0xFF1E40AF.toInt())
      .setContentTitle(name)
      .setContentText(getString(R.string.nexa_call_ongoing))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setOngoing(true)
      .setContentIntent(open)
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(name).build(), hangUp).setIsVideo(video))
      .build()
    try {
      ServiceCompat.startForeground(
        this, ID, notification,
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
      )
    } catch (e: Exception) {
      // Refusé par le système : l'appel continue tant que l'écran est allumé.
      Log.w(CallRinger.TAG, "service d'appel refusé", e)
      stopSelf()
      return START_NOT_STICKY
    }
    if (wake == null) {
      wake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nexa:call").apply { acquire(4 * 60 * 60 * 1000L) }
    }
    return START_NOT_STICKY
  }

  // App balayée des apps récentes pendant l'appel : l'appel est fini de ce côté.
  override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

  override fun onDestroy() {
    wake?.let { if (it.isHeld) it.release() }
    wake = null
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "calls_ongoing"
    private const val ID = 7002

    fun start(context: Context, name: String, video: Boolean) {
      // Un service « micro » sans l'autorisation du micro est refusé par le système.
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
      try {
        // ⚠️ `startService` et non `startForegroundService` : l'app est à l'écran à cet instant,
        // et le second fait PLANTER l'app si le passage au premier plan échoue ensuite.
        context.startService(Intent(context, OngoingCallService::class.java).putExtra("name", name).putExtra("video", video))
      } catch (e: Exception) {
        Log.w(CallRinger.TAG, "service d'appel non démarré", e)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, OngoingCallService::class.java))
    }
  }
}
