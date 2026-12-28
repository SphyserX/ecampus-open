package io.github.sphyserx.ecampus

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Rappels locaux : la liste vient du JS (local/reminders.mjs), gardée ici pour être reprogrammée au redémarrage du
 * téléphone. Chaque alarme revérifie au moment de sonner que le devoir n'a pas été rendu entre-temps (base mise à jour
 * par la synchro, y compris en arrière-plan) : un devoir rendu ne déclenche plus de rappel.
 */
object Reminders {
    const val CHANNEL = "rappels"
    private const val PREFS = "ecampus_rappels"
    private const val ROUTE = "route"
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    private val ROUTE_FORM = Regex("^#/[a-z]*(/\\d+)?$")

    fun channel(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Rappels des devoirs et DS", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "Échéances, DS, nouveaux devoirs, annonces"
            nm.createNotificationChannel(ch)
        }
    }

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun alarmIntent(c: Context, item: JSONObject): PendingIntent {
        val i = Intent(c, ReminderReceiver::class.java).setAction("rappel").putExtra("item", item.toString())
        return PendingIntent.getBroadcast(c, item.getInt("id"), i, FLAGS)
    }

    /** Remplace tous les rappels programmés par cette liste ({ id, at (s), title, body, route, assignId? }). */
    fun replace(c: Context, items: JSONArray) {
        val am = c.getSystemService(AlarmManager::class.java)
        val old = JSONArray(prefs(c).getString("items", "[]"))
        for (k in 0 until old.length()) am.cancel(alarmIntent(c, old.getJSONObject(k)))
        prefs(c).edit { putString("items", items.toString()) }
        arm(c)
    }

    /** (Re)programme les rappels gardés qui sont encore à venir : au remplacement et au redémarrage du téléphone. */
    fun arm(c: Context) {
        val am = c.getSystemService(AlarmManager::class.java)
        val items = JSONArray(prefs(c).getString("items", "[]"))
        val now = System.currentTimeMillis()
        // Alarmes à l'heure exacte : à demander à l'utilisateur à partir d'Android 12.
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        for (k in 0 until items.length()) {
            val item = items.getJSONObject(k)
            val at = TimeUnit.SECONDS.toMillis(item.getLong("at"))
            if (at <= now) continue
            val pi = alarmIntent(c, item)
            if (exact) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        }
    }

    /** Affiche une notification ; la toucher ouvre l'appli sur `route` (#/a/123, #/news, …). */
    fun show(c: Context, id: Int, title: String, body: String, route: String) {
        channel(c)
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return
        val open = Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(ROUTE, route)
        val n = NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ecampus)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, id, open, FLAGS))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        try {
            NotificationManagerCompat.from(c).notify(id, n)
        } catch (expected: SecurityException) {
            // Permission des notifications retirée entre la vérification et l'affichage : rien à afficher.
        }
    }

    /** Route reçue d'une notification, si elle a la forme attendue (#/ suivi de lettres et d'un numéro facultatif). */
    fun routeOf(intent: Intent?): String? = intent?.getStringExtra(ROUTE)?.takeIf { ROUTE_FORM.matches(it) }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val item = intent.getStringExtra("item")?.let { runCatching { JSONObject(it) }.getOrNull() }
        if (item != null && !submittedSince(context, item)) {
            val route = item.optString("route", "#/")
            Reminders.show(context, item.getInt("id"), item.getString("title"), item.getString("body"), route)
        }
    }

    /** Rendu entre-temps (synchro en arrière-plan, ou sur le site puis relu) : plus de rappel, sauf dépôt préparé. */
    private fun submittedSince(context: Context, item: JSONObject): Boolean {
        val assign = item.optLong("assignId", 0L)
        return assign > 0 && !item.optBoolean("pending", false) && Db.isSubmitted(context, assign)
    }
}

class BootReceiver : BroadcastReceiver() {
    // Chaînes écrites en clair : la constante d'AlarmManager n'existe qu'à partir d'Android 12, ce message aussi.
    private val actions = setOf(
        Intent.ACTION_BOOT_COMPLETED,
        "android.intent.action.QUICKBOOT_POWERON",
        "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED",
    )

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in actions) {
            Reminders.arm(context)
            SyncWorker.schedule(context)
        }
    }
}
