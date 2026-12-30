package io.github.sphyserx.ecampus

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteException
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Rappels locaux : la liste vient du JS (local/reminders.mjs), gardée ici pour être reprogrammée au redémarrage du
 * téléphone, et refaite appli fermée par la synchro en arrière-plan pour les devoirs, les tests et les tâches
 * personnelles (ReminderPlan).
 * Chaque alarme revérifie dans la base, au moment de sonner, que l'élément est encore à faire et pour la même
 * échéance : un devoir rendu, fait, retiré ou déplacé ne sonne plus.
 */
object Reminders {
    const val CHANNEL = "rappels"
    private const val PREFS = "ecampus_rappels"
    private const val ROUTE = "route"

    /** Ce que désignent les rappels que le natif sait refaire. */
    private val REBUILT = listOf("assignId", "quizId", "persoId")

    /** Android limite le nombre d'alarmes d'une appli : les plus proches seulement (même plafond que le JS). */
    private const val MAX_SCHEDULED = 64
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

    /**
     * Remplace tous les rappels programmés par cette liste (forme : planReminders, mobile/local/reminders.mjs).
     * Un rappel dont l'heure est passée n'est pas annulé : sans alarme exacte, Android peut le sonner plusieurs minutes
     * plus tard, et il se revérifie à ce moment-là.
     */
    fun replace(c: Context, items: JSONArray) {
        val am = c.getSystemService(AlarmManager::class.java)
        val now = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
        val old = JSONArray(prefs(c).getString("items", "[]")).objects()
        for (item in old.filter { it.getLong("at") > now }) am.cancel(alarmIntent(c, item))
        prefs(c).edit { putString("items", items.toString()) }
        arm(c)
    }

    /** Rappels des devoirs, tests et tâches refaits appli fermée ; ceux des DS, que seul le JS connaît, sont gardés. */
    fun replan(c: Context, items: List<JSONObject>, now: Long) {
        val exams = JSONArray(prefs(c).getString("items", "[]")).objects()
            .filter { item -> REBUILT.none(item::has) && item.getLong("at") > now }
        replace(c, JSONArray((exams + items).sortedBy { it.getLong("at") }.take(MAX_SCHEDULED)))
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
        val open = openIntent(c, route)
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

    /** Intention qui ouvre l'appli sur `route`, pour une notification, le widget ou un partage. */
    fun openIntent(c: Context, route: String): Intent = Intent(c, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra(ROUTE, route)

    /** Route reçue d'une notification, si elle a la forme attendue (#/ suivi de lettres et d'un numéro facultatif). */
    fun routeOf(intent: Intent?): String? = intent?.getStringExtra(ROUTE)?.takeIf { ROUTE_FORM.matches(it) }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val item = intent.getStringExtra("item")?.let { runCatching { JSONObject(it) }.getOrNull() }
        if (item != null && !isStale(context, item)) {
            val route = item.optString("route", "#/")
            Reminders.show(context, item.getInt("id"), item.getString("title"), item.getString("body"), route)
        }
    }

    /**
     * Plus rien à rappeler (Deadlines.isStale). Base pas encore migrée : l'envoi seul compte. Base illisible à cet
     * instant (occupée) : le rappel est montré, un rappel de trop vaut mieux qu'un rappel perdu.
     */
    private fun isStale(context: Context, item: JSONObject): Boolean = try {
        checkStale(context, item)
    } catch (expected: SQLiteException) {
        false
    }

    private fun checkStale(context: Context, item: JSONObject): Boolean {
        val now = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
        val stale = Db.use(context) { db -> if (Deadlines.ready(db)) Deadlines.isStale(db, item, now) else null }
        val assign = item.optLong("assignId")
        return stale ?: (assign > 0 && !item.optBoolean("pending", false) && Db.isSubmitted(context, assign))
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
