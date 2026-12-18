package sh.paseo.pdf

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import java.util.concurrent.Future
import kotlin.math.min

class PaseoPdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PaseoPdf")
    View(PaseoPdfView::class) {
      Events("onPageResult")
      AsyncFunction("loadPdf") { view: PaseoPdfView, input: ByteArray -> view.load(input) }
      Prop("pageIndex") { view: PaseoPdfView, index: Int -> view.setPage(index) }
      OnViewDestroys { view: PaseoPdfView -> view.release() }
    }
  }
}

class PaseoPdfView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private companion object {
    val worker = Executors.newSingleThreadExecutor()
    val main = Handler(Looper.getMainLooper())
    val header = Regex("^%PDF-[0-9]\\.[0-9]")
  }

  private val onPageResult by EventDispatcher<Map<String, Any?>>()
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val destination = RectF()
  private var input: ByteArray? = null
  private var page = 0
  private var generation = 0
  private var task: Future<*>? = null
  private var image: Bitmap? = null

  init {
    setWillNotDraw(false)
  }

  fun load(bytes: ByteArray) {
    require(bytes.size in 8..(8 * 1024 * 1024))
    require(header.containsMatchIn(String(bytes, 0, 8, Charsets.US_ASCII)))
    input = bytes
    update()
  }

  fun setPage(index: Int) {
    if (page == index) return
    page = index
    update()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    update()
  }

  override fun onDetachedFromWindow() {
    clearPage()
    super.onDetachedFromWindow()
  }

  fun release() {
    input = null
    clearPage()
  }

  private fun clearPage() {
    generation++
    task?.cancel(false)
    task = null
    image = null
    invalidate()
  }

  private fun update() {
    clearPage()
    val bytes = input ?: return
    if (!isAttachedToWindow) return
    val current = generation
    val index = page
    val cache = context.cacheDir
    val target = WeakReference(this)
    task = worker.submit {
      val frame = try {
        renderPdfPage(cache, bytes, index)
      } catch (_: Exception) {
        null
      } catch (_: OutOfMemoryError) {
        null
      }
      main.post {
        val view = target.get()
        if (view == null || view.generation != current) {
          frame?.bitmap?.recycle()
          return@post
        }
        view.image = frame?.bitmap
        view.invalidate()
        view.onPageResult(mapOf(
          "page" to index,
          "count" to (frame?.count ?: 0),
          "width" to (frame?.bitmap?.width ?: 0),
          "height" to (frame?.bitmap?.height ?: 0)
        ))
      }
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val bitmap = image ?: return
    val scale = min(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
    val dx = (width - bitmap.width * scale) / 2f
    val dy = (height - bitmap.height * scale) / 2f
    destination.set(dx, dy, width - dx, height - dy)
    canvas.drawBitmap(bitmap, null, destination, paint)
  }
}
