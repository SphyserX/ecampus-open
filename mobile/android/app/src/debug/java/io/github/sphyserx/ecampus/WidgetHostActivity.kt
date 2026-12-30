package io.github.sphyserx.ecampus

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.ViewGroup
import android.widget.FrameLayout
import java.io.File

/**
 * APK de test seulement : pose le widget à la taille demandée (dp), sans dépendre d'un lanceur, pour les essais sur
 * émulateur (après `appwidget grantbind`). `remove` le retire ; `shot` le dessine dans files/essai.png.
 */
class WidgetHostActivity : Activity() {
    private val host by lazy { AppWidgetHost(applicationContext, HOST) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent.getBooleanExtra("remove", false)) {
            host.deleteHost()
            return finish()
        }
        val manager = AppWidgetManager.getInstance(this)
        val provider = ComponentName(this, TodoWidget::class.java)
        host.deleteHost()
        val id = host.allocateAppWidgetId()
        check(manager.bindAppWidgetIdIfAllowed(id, provider)) { "bind refusé : appwidget grantbind" }
        val width = intent.getIntExtra("width", WIDTH)
        val height = intent.getIntExtra("height", HEIGHT)
        val view = host.createView(applicationContext, id, manager.getAppWidgetInfo(id))
        val density = resources.displayMetrics.density
        val frame = FrameLayout(this)
        frame.addView(view, FrameLayout.LayoutParams((width * density).toInt(), (height * density).toInt()))
        frame.setPadding(0, (TOP * density).toInt(), 0, 0)
        setContentView(frame)
        host.startListening()
        manager.updateAppWidgetOptions(id, options(width, height))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val view = findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        if (!intent.getBooleanExtra("shot", false) || view.width == 0) return
        val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(image))
        File(filesDir, "essai.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun options(width: Int, height: Int) = Bundle().apply {
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, width)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val sizes = arrayListOf(SizeF(width.toFloat(), height.toFloat()))
            putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, sizes)
        }
    }

    override fun onStart() {
        super.onStart()
        host.startListening()
    }

    private companion object {
        const val HOST = 1
        const val WIDTH = 320
        const val HEIGHT = 260
        const val TOP = 80
    }
}
