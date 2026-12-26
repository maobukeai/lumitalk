package com.lumitalk.fqapi

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * 嵌入式红果/番茄短剧引擎与黄果封面 AES-128-CBC 解密模块。
 * - 全程无 HTTP 监听端口、无明文回环流量，直接走 JNI 内存分发与本地缓存文件秒播；
 * - 解密后的明文 MP4 写入 cacheDir/fqapi_plain/，由 Rust 端自动执行 280MB LRU 清理；
 * - 黄果封面解密后缓存至 cacheDir/huangguo_covers/，限制 64MB LRU。
 */
class QingyuFqapiModule : Module() {
  // 拆分独立线程池，避免后台预热 MP4 下载或黄果封面解密占满线程阻塞当前集接口请求与起播
  private val apiExecutor = Executors.newFixedThreadPool(4)
  private val mediaExecutor = Executors.newFixedThreadPool(4)
  private val coverExecutor = Executors.newFixedThreadPool(3)
  private val coverWriteCount = AtomicInteger(0)
  @Volatile private var engineReady = false
  private val initLock = Any()

  private external fun nativeInit(dataDir: ByteArray, poolKeyHex: ByteArray): ByteArray
  private external fun nativeDispatchJson(path: ByteArray, query: ByteArray): ByteArray
  private external fun nativeMaterializeMp4(itemId: ByteArray, srcPath: ByteArray, outPath: ByteArray): ByteArray
  private external fun nativeShutdown()

  companion object {
    private const val PLAIN_MP4_CACHE_DIR = "fqapi_plain_v2"
    private const val LEGACY_PLAIN_MP4_CACHE_DIR = "fqapi_plain"
    private const val MAX_COVER_BYTES = 10 * 1024 * 1024
    private const val MAX_COVER_CACHE_BYTES = 64L * 1024L * 1024L
    private val HUANGGUO_KEY = "f5d965df75336270".toByteArray(Charsets.UTF_8)
    private val HUANGGUO_IV = "97b60394abc2fbe1".toByteArray(Charsets.UTF_8)

    private val nativeLoaded: Boolean = try {
      System.loadLibrary("fqapi_embedded")
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun getOrCreatePoolKeyHex(dataDir: File): String {
    val keyFile = File(dataDir, "pool.key")
    if (keyFile.isFile) {
      val existing = keyFile.readText(Charsets.UTF_8).trim()
      if (existing.length == 64 && existing.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) {
        return existing.lowercase()
      }
    }
    val bytes = ByteArray(32)
    SecureRandom().nextBytes(bytes)
    val hex = bytes.joinToString("") { "%02x".format(it) }
    dataDir.mkdirs()
    keyFile.writeText(hex, Charsets.UTF_8)
    return hex
  }

  private fun ensureInitializedLocked(): String? {
    if (!nativeLoaded) return "当前安装包未内置红果引擎（请使用包含 arm64-v8a 的完整 APK）。"
    if (engineReady) return null
    val ctx = appContext.reactContext ?: return "Android Context 尚未就绪。"
    val dataDir = File(ctx.filesDir, "fqapi")
    dataDir.mkdirs()
    val poolKeyHex = getOrCreatePoolKeyHex(dataDir)
    val res = nativeInit(
      dataDir.absolutePath.toByteArray(Charsets.UTF_8),
      poolKeyHex.toByteArray(Charsets.UTF_8)
    ).toString(Charsets.UTF_8)
    return if (res == "OK") {
      engineReady = true
      // 清理旧版（含畸形 8 字节 sinf->free 头）明文 MP4 缓存目录，防止升级后复用坏文件
      try {
        val legacyDir = File(ctx.cacheDir, LEGACY_PLAIN_MP4_CACHE_DIR)
        if (legacyDir.exists()) legacyDir.deleteRecursively()
      } catch (_: Throwable) {
        // ignore legacy cleanup errors
      }
      null
    } else {
      res.removePrefix("ERR:").ifBlank { "内置红果引擎启动失败。" }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("QingyuFqapi")

    Function("isAvailable") { nativeLoaded }

    AsyncFunction("initEngine") { promise: Promise ->
      apiExecutor.execute {
        try {
          val err = synchronized(initLock) { ensureInitializedLocked() }
          if (err == null) promise.resolve(true)
          else promise.reject("FQAPI_INIT_ERROR", err, null)
        } catch (t: Throwable) {
          promise.reject("FQAPI_INIT_ERROR", t.message ?: "内置红果引擎初始化异常。", t)
        }
      }
    }

    AsyncFunction("dispatchJson") { path: String, query: String, promise: Promise ->
      apiExecutor.execute {
        try {
          val err = synchronized(initLock) { ensureInitializedLocked() }
          if (err != null) {
            promise.reject("FQAPI_INIT_ERROR", err, null)
            return@execute
          }
          val result = nativeDispatchJson(
            path.toByteArray(Charsets.UTF_8),
            query.toByteArray(Charsets.UTF_8)
          ).toString(Charsets.UTF_8)
          promise.resolve(result)
        } catch (t: Throwable) {
          promise.reject("FQAPI_DISPATCH_ERROR", t.message ?: "红果接口调用失败。", t)
        }
      }
    }

    AsyncFunction("resolveMp4FileUri") { itemId: String, srcPath: String, promise: Promise ->
      mediaExecutor.execute {
        try {
          val err = synchronized(initLock) { ensureInitializedLocked() }
          if (err != null) {
            promise.reject("FQAPI_INIT_ERROR", err, null)
            return@execute
          }
          val ctx = appContext.reactContext
            ?: run {
              promise.reject("FQAPI_CTX_ERROR", "Android Context 尚未就绪。", null)
              return@execute
            }
          if (!Regex("^\\d{6,24}$").matches(itemId)) {
            promise.reject("FQAPI_ARG_ERROR", "无效的视频 ID。", null)
            return@execute
          }
          val outDir = File(ctx.cacheDir, PLAIN_MP4_CACHE_DIR)
          outDir.mkdirs()
          val outFile = File(outDir, "$itemId.mp4")
          val status = nativeMaterializeMp4(
            itemId.toByteArray(Charsets.UTF_8),
            srcPath.toByteArray(Charsets.UTF_8),
            outFile.absolutePath.toByteArray(Charsets.UTF_8)
          ).toString(Charsets.UTF_8)
          if (status == "OK" && outFile.isFile && outFile.length() > 1024L) {
            outFile.setLastModified(System.currentTimeMillis())
            promise.resolve("file://${outFile.absolutePath}")
          } else {
            val detail = status.removePrefix("ERR:").ifBlank { "视频解密失败。" }
            promise.reject("FQAPI_MEDIA_ERROR", detail, null)
          }
        } catch (t: Throwable) {
          promise.reject("FQAPI_MEDIA_ERROR", t.message ?: "视频流解密异常。", t)
        }
      }
    }

    AsyncFunction("decryptHuangguoCover") { coverUrl: String, promise: Promise ->
      coverExecutor.execute {
        try {
          val parsed = URL(coverUrl.trim())
          val host = parsed.host.lowercase()
          if (parsed.protocol != "https" || !(host == "hfdqcn.cn" || host.endsWith(".hfdqcn.cn"))) {
            promise.resolve(coverUrl)
            return@execute
          }
          val ctx = appContext.reactContext
            ?: run {
              promise.reject("HG_CTX_ERROR", "Android Context 尚未就绪。", null)
              return@execute
            }
          val digest = MessageDigest.getInstance("SHA-256")
            .digest(coverUrl.toByteArray(Charsets.UTF_8))
            .take(16)
            .joinToString("") { "%02x".format(it) }
          val cacheDir = File(ctx.cacheDir, "huangguo_covers")
          cacheDir.mkdirs()
          // O(1) 精确扩展名探测，避免每次封面请求 O(N) 枚举整个缓存目录
          val cached = listOf("jpg", "webp", "png", "gif")
            .asSequence()
            .map { ext -> File(cacheDir, "$digest.$ext") }
            .firstOrNull { it.isFile && it.length() > 128L }
          if (cached != null) {
            promise.resolve("file://${cached.absolutePath}")
            return@execute
          }

          val conn = (parsed.openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 12_000
            setRequestProperty("Referer", "https://huangguoai.com/")
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) LumiTalk/5.19.0")
          }
          val rawBytes = try {
            if (conn.responseCode !in 200..299) {
              promise.reject("HG_COVER_HTTP", "封面加载失败（HTTP ${conn.responseCode}）。", null)
              return@execute
            }
            val input = conn.inputStream
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(8192)
            while (true) {
              val n = input.read(buf)
              if (n <= 0) break
              if (out.size() + n > MAX_COVER_BYTES) {
                promise.reject("HG_COVER_SIZE", "封面文件过大。", null)
                return@execute
              }
              out.write(buf, 0, n)
            }
            out.toByteArray()
          } finally {
            conn.disconnect()
          }

          val decrypted = decryptCoverBytes(rawBytes)
          if (decrypted == null) {
            promise.reject("HG_COVER_DECRYPT", "封面解密失败。", null)
            return@execute
          }
          val (bytes, ext) = decrypted
          val dest = File(cacheDir, "$digest.$ext")
          val tmp = File(cacheDir, "$digest.$ext.tmp")
          tmp.writeBytes(bytes)
          tmp.renameTo(dest)
          if (coverWriteCount.incrementAndGet() % 40 == 0) {
            pruneCoverCache(cacheDir)
          }
          promise.resolve("file://${dest.absolutePath}")
        } catch (t: Throwable) {
          promise.reject("HG_COVER_ERROR", t.message ?: "黄果封面解密异常。", t)
        }
      }
    }

    OnDestroy {
      if (nativeLoaded && engineReady) {
        try {
          nativeShutdown()
        } catch (_: Throwable) {
          // ignore shutdown errors
        }
      }
      apiExecutor.shutdownNow()
      mediaExecutor.shutdownNow()
      coverExecutor.shutdownNow()
    }
  }

  private fun detectImageExt(buf: ByteArray): String? {
    if (buf.size < 12) return null
    if (buf[0] == 0xFF.toByte() && buf[1] == 0xD8.toByte() && buf[2] == 0xFF.toByte()) return "jpg"
    if (buf[0] == 0x89.toByte() && buf[1] == 0x50.toByte() && buf[2] == 0x4E.toByte() && buf[3] == 0x47.toByte()) return "png"
    val riff = String(buf, 0, 4, Charsets.US_ASCII)
    val webp = String(buf, 8, 4, Charsets.US_ASCII)
    if (riff == "RIFF" && webp == "WEBP") return "webp"
    if (String(buf, 0, 4, Charsets.US_ASCII) == "GIF8") return "gif"
    return null
  }

  private fun decryptCoverBytes(raw: ByteArray): Pair<ByteArray, String>? {
    detectImageExt(raw)?.let { return raw to it }
    if (raw.isEmpty() || raw.size % 16 != 0) return null
    return try {
      val cipher = Cipher.getInstance("AES/CBC/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(HUANGGUO_KEY, "AES"), IvParameterSpec(HUANGGUO_IV))
      var out = cipher.doFinal(raw)
      val pad = out.last().toInt() and 0xFF
      if (pad in 1..16 && out.size >= pad && (1..pad).all { (out[out.size - it].toInt() and 0xFF) == pad }) {
        out = out.copyOfRange(0, out.size - pad)
      }
      val ext = detectImageExt(out) ?: return null
      if (ext == "jpg") {
        var eoi = -1
        for (i in out.size - 2 downTo 0) {
          if (out[i] == 0xFF.toByte() && out[i + 1] == 0xD9.toByte()) {
            eoi = i
            break
          }
        }
        if (eoi > 0) out = out.copyOfRange(0, eoi + 2)
      }
      out to ext
    } catch (_: Throwable) {
      null
    }
  }

  private fun pruneCoverCache(dir: File) {
    val files = dir.listFiles()?.filter { it.isFile }?.sortedBy { it.lastModified() } ?: return
    var total = files.sumOf { it.length() }
    for (file in files) {
      if (total <= MAX_COVER_CACHE_BYTES) break
      val len = file.length()
      if (file.delete()) total -= len
    }
  }
}
