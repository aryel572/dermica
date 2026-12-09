package com.mobile


import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class SubsetDirectoryModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  override fun getName() = "SubsetDirectoryAccess"

  @ReactMethod
  fun getDirectoryName(uriString: String, promise: Promise) {
    try {
      val uri = Uri.parse(uriString)
      val documentId = DocumentsContract.getTreeDocumentId(uri)
      val documentUri = DocumentsContract.buildDocumentUriUsingTree(uri, documentId)
      val cursor = reactApplicationContext.contentResolver.query(
        documentUri,
        arrayOf(Document.COLUMN_DISPLAY_NAME),
        null,
        null,
        null,
      ) ?: throw IllegalStateException("No se pudo leer el nombre de la carpeta.")
      cursor.use {
        if (!it.moveToFirst()) throw IllegalStateException("La carpeta seleccionada no está disponible.")
        promise.resolve(it.getString(it.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME)))
      }
    } catch (error: Exception) {
      promise.reject("SUBSET_DIRECTORY_NAME", error.message ?: "No se pudo leer el nombre.", error)
    }
  }

  @ReactMethod
  fun listChildren(uriString: String, promise: Promise) {
    try {
      val uri = Uri.parse(uriString)
      val documentId = if (uri.pathSegments.contains("document")) {
        DocumentsContract.getDocumentId(uri)
      } else {
        DocumentsContract.getTreeDocumentId(uri)
      }
      val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(uri, documentId)
      val projection = arrayOf(
        Document.COLUMN_DOCUMENT_ID,
        Document.COLUMN_DISPLAY_NAME,
        Document.COLUMN_MIME_TYPE,
        Document.COLUMN_SIZE,
      )
      val output = Arguments.createArray()
      val cursor = reactApplicationContext.contentResolver.query(
        childrenUri, projection, null, null, null,
      ) ?: throw IllegalStateException("No se pudo leer la carpeta seleccionada.")
      cursor.use {
        while (it.moveToNext()) {
          val id = it.getString(it.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID))
          val name = it.getString(it.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME))
          val mime = it.getString(it.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE))
          val item = Arguments.createMap()
          item.putString("name", name)
          item.putString("uri", DocumentsContract.buildDocumentUriUsingTree(uri, id).toString())
          item.putBoolean("isDirectory", mime == Document.MIME_TYPE_DIR)
          output.pushMap(item)
        }
      }
      promise.resolve(output)
    } catch (error: Exception) {
      promise.reject("SUBSET_DIRECTORY_READ", error.message ?: "No se pudo leer la carpeta.", error)
    }
  }
}
