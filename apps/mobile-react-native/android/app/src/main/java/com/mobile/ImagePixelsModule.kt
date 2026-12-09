package com.mobile


import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableNativeArray
import java.io.File





class ImagePixelsModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  override fun getName() = "ImagePixels"

  @ReactMethod
  fun copyContentUriToCache(uri: String, fileName: String, promise: Promise) {
    try {
      val name = fileName.substringAfterLast('/').replace(Regex("[^A-Za-z0-9._-]"), "_")
      val target = File(reactApplicationContext.cacheDir, "${System.currentTimeMillis()}-$name")
      val input = reactApplicationContext.contentResolver.openInputStream(Uri.parse(uri))
        ?: throw IllegalStateException("No se pudo abrir el URI SAF: $uri")
      input.use { source -> target.outputStream().use { output -> source.copyTo(output) } }
      if (!target.isFile || target.length() == 0L) {
        target.delete()
        throw IllegalStateException("El URI SAF no produjo un archivo local: $uri")
      }
      promise.resolve(target.absolutePath)
    } catch (error: Exception) {
      promise.reject("SAF_COPY_FAILED", error.message ?: "No se pudo copiar el archivo SAF.", error)
    }
  }

  @ReactMethod
  fun decodeJpegToRgb(path: String, promise: Promise) {
    try {
      val bitmap: Bitmap = BitmapFactory.decodeFile(path)
        ?: throw IllegalStateException("No se pudo decodificar la imagen en $path.")
      val width = bitmap.width
      val height = bitmap.height
      val pixels = IntArray(width * height)
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
      bitmap.recycle()
      val out: WritableArray = WritableNativeArray()
      for (pixel in pixels) {
        out.pushInt((pixel shr 16) and 0xff)
        out.pushInt((pixel shr 8) and 0xff)
        out.pushInt(pixel and 0xff)
      }
      promise.resolve(out)
    } catch (error: Exception) {
      promise.reject("IMAGE_PIXELS_FAILED", error.message ?: "No se pudo decodificar la imagen.", error)
    }
  }
}
