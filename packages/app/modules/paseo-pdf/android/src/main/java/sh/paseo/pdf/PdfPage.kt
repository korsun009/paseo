package sh.paseo.pdf

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.RandomAccessFile
import kotlin.math.max

internal data class PdfFrame(val count: Int, val bitmap: Bitmap)

// PdfRenderer requires a seekable descriptor. Unlink the private file while
// empty so even a process death during PDF parsing leaves no document behind.
internal fun renderPdfPage(cache: File, bytes: ByteArray, index: Int): PdfFrame {
  val file = File.createTempFile("paseo-pdf-", ".tmp", cache)
  val source = try {
    RandomAccessFile(file, "rw")
  } finally {
    file.delete()
  }
  source.use {
    check(!file.exists())
    it.write(bytes)
    it.seek(0)
    ParcelFileDescriptor.dup(it.fd).use { descriptor ->
      PdfRenderer(descriptor).use { pdf ->
        val count = pdf.pageCount
        require(count in 1..500 && index in 0 until count)
        pdf.openPage(index).use { page ->
          val w = page.width
          val h = page.height
          require(w in 1..14400 && h in 1..14400)
          val scale = 2048.0 / max(w, h)
          val bitmap = Bitmap.createBitmap(
            max(1, (w * scale).toInt()),
            max(1, (h * scale).toInt()),
            Bitmap.Config.ARGB_8888
          )
          bitmap.eraseColor(Color.WHITE)
          page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          return PdfFrame(count, bitmap)
        }
      }
    }
  }
}
