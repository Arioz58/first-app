package expo.modules.nexacalls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors

/**
 * Faire sonner le téléphone, app fermée ou verrouillée.
 *
 * C'est la NOTIFICATION qui sonne (canal « Appels entrants », sonnerie choisie par la personne
 * dans son téléphone, en boucle) et qui ouvre `RingActivity` plein écran quand le téléphone est
 * verrouillé ou éteint. Téléphone utilisé : bandeau en haut, avec Répondre et Refuser.
 */
object CallRinger {
  const val TAG = "NexaCalls"
  private const val CHANNEL = "calls_ring"
  private const val ID = 7001
  private const val BLUE = 0xFF1E40AF.toInt()

  @Volatile var current: CallInfo? = null
    private set
  @Volatile var photo: Bitmap? = null
    private set
  var screen: WeakReference<RingActivity>? = null

  private val io = Executors.newCachedThreadPool()

  fun ring(context: Context, call: CallInfo, timeoutMs: Long) {
    // Attente bornée : la photo ne doit jamais retarder la sonnerie de plus d'une seconde.
    photo = null
    current = call
    val loading = call.photoUrl?.let { url -> io.submit<Bitmap?> { runCatching { download(url) }.getOrNull() } }
    val picture = runCatching { loading?.get(1200, TimeUnit.MILLISECONDS) }.getOrNull()
    // Raccroché pendant ce temps : ne surtout pas se mettre à sonner.
    if (current?.callId != call.callId) return
    photo = picture
    ensureChannel(context)

    val screenIntent = PendingIntent.getActivity(
      context, 1,
      call.putIn(Intent(context, RingActivity::class.java)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), FLAGS
    )
    val answer = PendingIntent.getActivity(
      context, 2,
      call.putIn(Intent(context, RingActivity::class.java)).putExtra(RingActivity.ANSWER, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), FLAGS
    )
    val decline = PendingIntent.getBroadcast(
      context, 3, call.putIn(Intent(context, CallActionReceiver::class.java).setAction(CallActionReceiver.DECLINE)), FLAGS
    )
    val caller = Person.Builder().setName(call.name).setImportant(true)
      .apply { picture?.let { setIcon(IconCompat.createWithBitmap(it)) } }.build()

    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(smallIcon(context))
      .setColor(BLUE)
      .setContentTitle(call.name)
      .setContentText(context.getString(if (call.video) R.string.nexa_call_video else R.string.nexa_call_audio))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setTimeoutAfter(timeoutMs)
      .setContentIntent(screenIntent)
      .setFullScreenIntent(screenIntent, true)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer).setIsVideo(call.video))
      .build()
    // Sonnerie en boucle jusqu'à la réponse, le refus ou la fin.
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    try {
      NotificationManagerCompat.from(context).notify(ID, notification)
    } catch (e: SecurityException) {
      Log.w(TAG, "notifications refusées, pas de sonnerie", e)
    }
    // Photo arrivée après la sonnerie (réseau lent) : l'écran d'appel la reçoit en cours de route.
    if (picture == null && loading != null) io.execute {
      val late = runCatching { loading.get(10, TimeUnit.SECONDS) }.getOrNull() ?: return@execute
      if (current?.callId != call.callId) return@execute
      photo = late
      screen?.get()?.let { it.runOnUiThread { it.refresh() } }
    }
  }

  /** L'appel ne sonne plus. `callId` d'un AUTRE appel : ignoré. */
  fun stop(context: Context, callId: String?) {
    val call = current
    if (call != null && callId != null && !call.callId.equals(callId, ignoreCase = true)) return
    current = null
    NotificationManagerCompat.from(context).cancel(ID)
    screen?.get()?.let { it.runOnUiThread { it.finishAndRemoveTask() } }
  }

  /**
   * Refuser sans démarrer l'app : le jeton signé reçu avec l'appel n'autorise que ce refus
   * (`src/lib/receipts.ts` côté serveur). Bloquant : à appeler hors du fil principal.
   */
  fun sendDecline(call: CallInfo) {
    val url = call.declineUrl ?: return
    try {
      val c = URL(url).openConnection() as HttpURLConnection
      c.requestMethod = "POST"
      c.connectTimeout = 6000
      c.readTimeout = 6000
      c.doOutput = true
      c.setRequestProperty("Content-Type", "application/json")
      c.outputStream.use {
        it.write(JSONObject().put("callId", call.callId).put("token", call.declineToken).toString().toByteArray())
      }
      if (c.responseCode !in 200..299) Log.w(TAG, "refus : réponse ${c.responseCode}")
      c.disconnect()
    } catch (e: Exception) {
      // Sans réseau : l'appelant entendra sonner jusqu'au bout, comme un appel sans réponse.
      Log.w(TAG, "refus non transmis", e)
    }
  }

  fun decline(context: Context, call: CallInfo, done: () -> Unit = {}) {
    stop(context, call.callId)
    io.execute { sendDecline(call); done() }
  }

  fun smallIcon(context: Context): Int =
    context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      .takeIf { it != 0 } ?: android.R.drawable.sym_call_incoming

  const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel = NotificationChannel(
      CHANNEL, context.getString(R.string.nexa_call_channel_ring), NotificationManager.IMPORTANCE_HIGH
    ).apply {
      setSound(
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
      )
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 1000, 2000)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
  }

  private fun download(url: String): Bitmap? {
    if (!url.startsWith("https://")) return null
    val c = URL(url).openConnection() as HttpURLConnection
    c.connectTimeout = 6000
    c.readTimeout = 6000
    val bytes = c.inputStream.use { it.readBytes() }
    // Une photo de profil peut faire plusieurs milliers de pixels : réduite dès la lecture.
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
    var sample = 1
    while (minOf(size.outWidth, size.outHeight) / (sample * 2) >= 256) sample *= 2
    val src = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: return null
    return round(src)
  }

  private fun round(src: Bitmap): Bitmap {
    val d = minOf(src.width, src.height)
    val square = Bitmap.createBitmap(src, (src.width - d) / 2, (src.height - d) / 2, d, d)
    val out = Bitmap.createBitmap(d, d, Bitmap.Config.ARGB_8888)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(square, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
    Canvas(out).drawCircle(d / 2f, d / 2f, d / 2f, paint)
    return out
  }
}
