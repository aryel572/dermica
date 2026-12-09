package com.mobile


import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

class Sha256FileModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  override fun getName() = "Sha256File"

  @ReactMethod
  fun sha256File(path: String, promise: Promise) {
    try {
      val digest = MessageDigest.getInstance("SHA-256")
      FileInputStream(File(path)).buffered().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          digest.update(buffer, 0, count)
        }
      }
      val hex = digest.digest().joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
      promise.resolve(hex)
    } catch (error: Exception) {
      promise.reject("SHA256_FILE_FAILED", error.message ?: "No se pudo calcular SHA-256.", error)
    }
  }
}
