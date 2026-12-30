package expo.modules.nexacalls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Les notifications autres que les appels (30/12/2026), affichées par NOTRE code.
 *
 * Avant, le serveur envoyait un titre et c'est Android qui affichait, sans réveiller l'app :
 * l'expéditeur restait sur une seule coche, et ni la vibration ni « Répondre » n'étaient possibles.
 */
object MessageNotifier {
  private const val ID = 7100
  private const val CHANNEL = "msg_"
  private const val BLUE = 0xFF1E40AF.toInt()
  private const val PALE = 0xFFEFF6FF.toInt()
  const val DATA = "nexa_data"
  const val REPLY_ID = "nexa_reply_id"
  const val REPLY_TEXT = "nexa_reply_text"

  @Volatile private var lastReply: Pair<String, Long>? = null
  private val io = Executors.newCachedThreadPool()

  /** Appelé sur le fil de Firebase, qui garde l'app éveillée jusqu'au retour de cette fonction. */
  fun receive(context: Context, data: JSONObject, sentAt: Long) {
    val receipt = data.text("receiptUrl")?.let { url ->
      io.submit {
        postJson(url, JSONObject().put("conversationId", data.optString("conversationId")).put("token", data.optString("receiptToken")))
      }
    }
    if (data.text("title") != null) {
      val url = data.text("avatarUrl")
      val loading = url?.let { io.submit<Bitmap?> { photo(context, it) } }
      // Attente bornée : la photo ne doit pas retarder l'alerte.
      val quick = runCatching { loading?.get(1500, TimeUnit.MILLISECONDS) }.getOrNull()
      show(context, data, sentAt, quick)
      if (quick == null && loading != null) {
        runCatching { loading.get(6, TimeUnit.SECONDS) }.getOrNull()?.let { refreshPhoto(context, data, it) }
      }
    }
    runCatching { receipt?.get(8, TimeUnit.SECONDS) }
  }

  @Synchronized
  private fun show(context: Context, data: JSONObject, sentAt: Long, photo: Bitmap?) {
    val conversationId = data.text("conversationId")
    if (conversationId == null || data.optString("type") != "new_message") {
      val builder = base(context, data)
        .setContentTitle(data.optString("title"))
        .setContentText(data.optString("body"))
        .setStyle(NotificationCompat.BigTextStyle().bigText(data.optString("body")))
      photo?.let { builder.setLargeIcon(it) }
      post(context, "other-${UUID.randomUUID()}", builder.build())
      return
    }
    val style = shown(context, conversationId) ?: NotificationCompat.MessagingStyle(me(context))
    style.addMessage(
      NotificationCompat.MessagingStyle.Message(data.text("messageBody") ?: data.optString("body"), sentAt, sender(data, photo))
    )
    conversation(context, data, style, photo, silent = false)
  }

  /** La photo arrive après l'alerte (réseau lent) : posée sans refaire sonner. */
  @Synchronized
  private fun refreshPhoto(context: Context, data: JSONObject, photo: Bitmap) {
    val id = data.text("conversationId") ?: return
    val old = shown(context, id) ?: return
    val style = NotificationCompat.MessagingStyle(me(context))
    old.messages.forEach { m ->
      // Mes propres réponses n'ont pas d'auteur. En groupe, chaque auteur garde son initiale.
      val author = if (m.person == null || isGroup(data)) m.person else sender(data, photo)
      style.addMessage(NotificationCompat.MessagingStyle.Message(m.text, m.timestamp, author))
    }
    conversation(context, data, style, photo, silent = true)
  }

  /** Réponse saisie : montrée aussitôt, sans quoi Android laisse tourner l'indicateur d'envoi. */
  @Synchronized
  fun showReply(context: Context, data: JSONObject, text: String) {
    val id = data.text("conversationId") ?: return
    val style = shown(context, id) ?: NotificationCompat.MessagingStyle(me(context))
    style.addMessage(NotificationCompat.MessagingStyle.Message(text, System.currentTimeMillis(), null as Person?))
    lastReply = id to SystemClock.elapsedRealtime()
    conversation(context, data, style, data.text("avatarUrl")?.let { cached(context, it) }, silent = true)
  }

  private fun conversation(
    context: Context, data: JSONObject, style: NotificationCompat.MessagingStyle, photo: Bitmap?, silent: Boolean
  ) {
    val id = data.optString("conversationId")
    val group = isGroup(data)
    val name = data.optString("displayName")
    val face = photo ?: if (group) people() else initial(name)
    style.isGroupConversation = group
    style.conversationTitle = if (group) name else null

    val reply = PendingIntent.getService(
      context, id.hashCode(),
      Intent(context, ReplyService::class.java).putExtra(DATA, data.toString())
        // Un identifiant par affichage : la même réponse remise deux fois ne part qu'une fois.
        .putExtra(REPLY_ID, UUID.randomUUID().toString()),
      // ⚠️ MUTABLE : c'est Android qui y dépose le texte saisi.
      PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
    )
    val label = context.getString(R.string.nexa_msg_reply)
    val builder = base(context, data)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setSilent(silent)
      .setLargeIcon(face)
      .addAction(
        NotificationCompat.Action.Builder(0, label, reply)
          .addRemoteInput(RemoteInput.Builder(REPLY_TEXT).setLabel(context.getString(R.string.nexa_msg_placeholder)).build())
          .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
          .setAllowGeneratedReplies(true)
          .build()
      )
    // Android 11+ : c'est ce raccourci qui fait de la notification une « conversation », avatar
    // rond à la place de l'icône de l'app.
    if (Build.VERSION.SDK_INT >= 30) runCatching {
      val shortcut = ShortcutInfoCompat.Builder(context, id)
        .setShortLabel(name.ifBlank { "Nexa" })
        .setLongLived(true)
        .setLocusId(LocusIdCompat(id))
        .setIcon(IconCompat.createWithBitmap(face))
        .setIntent(openIntent(context, data).setAction(Intent.ACTION_VIEW))
        .apply { if (!group) setPerson(person(name, face)) }
        .build()
      ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
      builder.setShortcutInfo(shortcut)
    }
    post(context, id, builder.build())
  }

  private fun base(context: Context, data: JSONObject) =
    NotificationCompat.Builder(context, channel(context, data.optString("sound")))
      .setSmallIcon(CallRinger.smallIcon(context))
      .setColor(BLUE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(NotificationCompat.DEFAULT_VIBRATE)
      .setAutoCancel(true)
      .setContentIntent(
        PendingIntent.getActivity(context, UUID.randomUUID().hashCode(), openIntent(context, data), CallRinger.FLAGS)
      )

  private fun openIntent(context: Context, data: JSONObject) =
    Intent(context, OpenActivity::class.java).putExtra(DATA, data.toString()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

  private fun post(context: Context, tag: String, notification: Notification) {
    try {
      NotificationManagerCompat.from(context).notify(tag, ID, notification)
    } catch (e: SecurityException) {
      Log.w(CallRinger.TAG, "notifications refusées", e)
    }
  }

  /** Les messages déjà affichés de cette conversation : relus sur la notification, l'app a pu être fermée entre-temps. */
  private fun shown(context: Context, conversationId: String): NotificationCompat.MessagingStyle? =
    context.getSystemService(NotificationManager::class.java).activeNotifications
      .firstOrNull { it.id == ID && it.tag == conversationId }
      ?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it.notification) }

  /** Conversation lue. */
  fun clear(context: Context, conversationId: String) {
    // ⚠️ Retirée dans la foulée d'une réponse, Android la garde affichée, indicateur d'envoi tournant
    // sans fin : il lui faut le temps de montrer la réponse.
    val replied = lastReply?.takeIf { it.first == conversationId }?.second ?: 0L
    val wait = replied + 1500 - SystemClock.elapsedRealtime()
    val cancel = Runnable { NotificationManagerCompat.from(context).cancel(conversationId, ID) }
    if (replied > 0 && wait > 0) Handler(Looper.getMainLooper()).postDelayed(cancel, wait) else cancel.run()
  }

  /** Déconnexion : rien de ce compte ne doit rester, raccourcis de l'icône compris. */
  fun clearAll(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.activeNotifications.filter { it.id == ID }.forEach { manager.cancel(it.tag, ID) }
    runCatching {
      val ids = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }
      ShortcutManagerCompat.removeAllDynamicShortcuts(context)
      if (ids.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, ids)
    }
    File(context.cacheDir, "avatars").deleteRecursively()
  }

  /**
   * Un canal PAR SON : Android ne laisse plus changer ni le son ni la VIBRATION d'un canal créé.
   * C'est pourquoi les anciens (`messages…`, créés sans vibration) sont remplacés, pas corrigés.
   */
  fun channel(context: Context, sound: String?): String {
    val s = sound?.takeIf { it.isNotBlank() } ?: "nexa"
    val id = CHANNEL + s
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return id
    val manager = context.getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(id) == null) {
      val file = if (s == "nexa") "notification" else "notif_$s"
      val known = context.resources.getIdentifier(file, "raw", context.packageName) != 0
      val uri = if (s != "system" && known) Uri.parse("android.resource://${context.packageName}/raw/$file")
      else RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      manager.createNotificationChannel(
        NotificationChannel(id, context.getString(R.string.nexa_msg_channel), NotificationManager.IMPORTANCE_HIGH).apply {
          setSound(
            uri,
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
          )
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 250, 150, 250)
        }
      )
    }
    manager.notificationChannels.map { it.id }
      .filter { it != id && (it.startsWith(CHANNEL) || it == "messages" || it.startsWith("messages_") || it == "default") }
      .forEach { manager.deleteNotificationChannel(it) }
    return id
  }

  private fun isGroup(data: JSONObject) = data.text("senderName") != null

  private fun me(context: Context) = Person.Builder().setName(context.getString(R.string.nexa_msg_me)).build()

  private fun person(name: String, face: Bitmap) =
    Person.Builder().setName(name.ifBlank { "Nexa" }).setKey(name).setIcon(IconCompat.createWithBitmap(face)).build()

  /** En groupe, la photo reçue est celle du GROUPE : l'auteur garde son initiale. */
  private fun sender(data: JSONObject, photo: Bitmap?): Person {
    val author = data.text("senderName")
    val name = author ?: data.optString("displayName")
    return person(name, if (author == null && photo != null) photo else initial(name))
  }

  private fun disc(draw: (Canvas, Paint) -> Unit): Bitmap {
    val out = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = PALE }
    val canvas = Canvas(out)
    canvas.drawCircle(96f, 96f, 96f, paint)
    paint.color = BLUE
    draw(canvas, paint)
    return out
  }

  /** Mêmes avatars par défaut que l'app et l'extension iOS. */
  private fun initial(name: String) = disc { canvas, paint ->
    val trimmed = name.trim()
    val letter = if (trimmed.isEmpty()) "?" else String(Character.toChars(trimmed.codePointAt(0))).uppercase()
    paint.textSize = 88f
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textAlign = Paint.Align.CENTER
    canvas.drawText(letter, 96f, 96f - (paint.ascent() + paint.descent()) / 2, paint)
  }

  private fun people() = disc { canvas, paint ->
    fun figure(x: Float, scale: Float) {
      canvas.drawCircle(x, 78f, 20f * scale, paint)
      canvas.drawRoundRect(x - 34f * scale, 106f, x + 34f * scale, 106f + 40f * scale, 24f, 24f, paint)
    }
    figure(124f, 0.8f)
    paint.color = PALE
    canvas.drawCircle(80f, 78f, 26f, paint)
    canvas.drawRoundRect(40f, 100f, 120f, 152f, 28f, 28f, paint)
    paint.color = BLUE
    figure(80f, 1f)
  }

  /** Photos gardées sur le téléphone : la suivante s'affiche sans attendre le réseau. */
  private fun file(context: Context, url: String) =
    File(File(context.cacheDir, "avatars").apply { mkdirs() }, UUID.nameUUIDFromBytes(url.toByteArray()).toString())

  private fun cached(context: Context, url: String): Bitmap? =
    file(context, url).takeIf { it.exists() }?.let { BitmapFactory.decodeFile(it.path) }

  private fun photo(context: Context, url: String): Bitmap? =
    cached(context, url) ?: runCatching { CallRinger.download(url) }.getOrNull()?.also { b ->
      runCatching {
        // Écrit à côté puis renommé : une lecture simultanée ne voit jamais un fichier à moitié écrit.
        val target = file(context, url)
        val part = File(target.path + UUID.randomUUID())
        part.outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
        part.renameTo(target)
      }
    }

  private fun JSONObject.text(key: String) = optString(key).takeIf { it.isNotEmpty() && it != "null" }
}
