package com.lumitalk.voice

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.Settings
import android.util.Base64
import android.view.WindowManager
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private const val INPUT_RATE = 16000
private const val OUTPUT_RATE = 24000
private const val FRAME_BYTES = INPUT_RATE * 2 / 25 // 40 ms
private const val MAX_QUEUE_BYTES = OUTPUT_RATE * 2 * 120
private const val UNKNOWN_PLAYED_FRAMES = -1L

/** No audio files or network access. Only an explicit foreground call owns audio focus. */
class QingyuVoiceModule : Module() {
  private val lock = Any()
  private val main = Handler(Looper.getMainLooper())
  private val reader = LocalReader()
  @Volatile private var activeId = 0
  @Volatile private var input: AudioRecord? = null
  private var inputOwnedByThread = false
  private val effects = mutableListOf<AudioEffect>()
  private var output: CallOutput? = null
  private var manager: AudioManager? = null
  private var focusOwner: Any? = null
  private var releaseFocus: (() -> Unit)? = null
  private var routing: CallRouting? = null
  private var previousMode = AudioManager.MODE_NORMAL
  private var background = false

  override fun definition() = ModuleDefinition {
    Name("QingyuVoice")
    Events("onPcm", "onAudioFailure", "onOutputChange")

    AsyncFunction("localVoiceIds") { promise: expo.modules.kotlin.Promise ->
      reader.list(appContext.reactContext, promise)
    }
    AsyncFunction("readLocal") { id: String, text: String, voice: String, rate: Double, promise: expo.modules.kotlin.Promise ->
      reader.speak(appContext.reactContext, id, text, voice, rate, promise)
    }
    Function("stopLocalReading") { id: String -> reader.stop(id) }
    Function("supportedAbis") { Build.SUPPORTED_ABIS.toList() }
    AsyncFunction("getWindowBrightness") { promise: expo.modules.kotlin.Promise ->
      main.post {
        val result = runCatching {
          val activity = appContext.currentActivity
          val winBrightness = activity?.window?.attributes?.screenBrightness ?: -1f
          if (winBrightness in 0.0f..1.0f) {
            winBrightness.toDouble()
          } else {
            val ctx = appContext.reactContext
            val sysRaw = if (ctx != null) {
              Settings.System.getInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 180)
            } else {
              180
            }
            val configMax = if (ctx != null) {
              val resId = ctx.resources.getIdentifier(
                "config_screenBrightnessSettingMaximum",
                "integer",
                "android"
              )
              if (resId != 0) runCatching { ctx.resources.getInteger(resId) }.getOrDefault(255) else 255
            } else {
              255
            }
            val effectiveMax = when {
              sysRaw > configMax && sysRaw <= 1023 -> 1023
              sysRaw > configMax && sysRaw <= 2047 -> 2047
              sysRaw > configMax && sysRaw <= 4095 -> 4095
              sysRaw > configMax -> 16383
              configMax > 0 -> configMax
              else -> 255
            }
            (sysRaw.toDouble() / effectiveMax.toDouble()).coerceIn(0.08, 1.0)
          }
        }.getOrDefault(0.72)
        promise.resolve(result)
      }
    }
    AsyncFunction("setWindowBrightness") { value: Double, promise: expo.modules.kotlin.Promise ->
      val clamped = value.toFloat().coerceIn(0.08f, 1.0f)
      main.post {
        val ok = runCatching {
          val win = appContext.currentActivity?.window ?: return@runCatching false
          val lp = win.attributes
          lp.screenBrightness = clamped
          win.attributes = lp
          true
        }.getOrDefault(false)
        promise.resolve(ok)
      }
    }
    AsyncFunction("resetWindowBrightness") { promise: expo.modules.kotlin.Promise ->
      main.post {
        val ok = runCatching {
          val win = appContext.currentActivity?.window ?: return@runCatching false
          val lp = win.attributes
          lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
          win.attributes = lp
          true
        }.getOrDefault(false)
        promise.resolve(ok)
      }
    }
    Function("canRequestPackageInstalls") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) true
      else runCatching {
        appContext.reactContext?.packageManager?.canRequestPackageInstalls() ?: false
      }.getOrDefault(false)
    }
    Function("openInstallUnknownAppsSettings") {
      val ctx = appContext.reactContext ?: return@Function false
      runCatching {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${ctx.packageName}")
          )
        } else {
          Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:${ctx.packageName}")
          )
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        true
      }.getOrElse {
        runCatching {
          val fallback = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:${ctx.packageName}")
          )
          fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          ctx.startActivity(fallback)
          true
        }.getOrDefault(false)
      }
    }
    AsyncFunction("sha256File") { fileUri: String, promise: expo.modules.kotlin.Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve(null)
        return@AsyncFunction
      }
      thread(name = "Qingyu-ApkHash", isDaemon = true) {
        val digestHex = runCatching {
          val file = resolveCachedApkFile(ctx, fileUri) ?: return@runCatching null
          val digest = MessageDigest.getInstance("SHA-256")
          val buffer = ByteArray(64 * 1024)
          FileInputStream(file).use { stream ->
            while (true) {
              val read = stream.read(buffer)
              if (read <= 0) break
              digest.update(buffer, 0, read)
            }
          }
          digest.digest().joinToString("") { "%02x".format(it) }
        }.getOrNull()
        promise.resolve(digestHex)
      }
    }
    AsyncFunction("installApk") { fileUri: String, promise: expo.modules.kotlin.Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve("error")
        return@AsyncFunction
      }
      val file = resolveCachedApkFile(ctx, fileUri)
      if (file == null) {
        promise.resolve("error")
        return@AsyncFunction
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val allowed = runCatching { ctx.packageManager.canRequestPackageInstalls() }
          .getOrDefault(false)
        if (!allowed) {
          promise.resolve("permission_required")
          return@AsyncFunction
        }
      }
      val launched = runCatching {
        val authority = "${ctx.packageName}.FileSystemFileProvider"
        val contentUri = FileProvider.getUriForFile(ctx, authority, file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(contentUri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(intent)
        true
      }.getOrDefault(false)
      promise.resolve(if (launched) "opened" else "error")
    }

    AsyncFunction("startInput") { id: Int ->
      reader.stop()
      synchronized(lock) {
        check(!background) { "Audio requires an active foreground screen" }
        try {
          stopInputLocked()
          activeId = id
          if (output == null) openOutputLocked()
          openInputLocked(id)
          routing?.let { reportRoute(it, true) }
        } catch (error: Exception) {
          closeLocked()
          throw error
        }
      }
    }

    AsyncFunction("stopInput") { id: Int ->
      synchronized(lock) {
        if (activeId == id) stopInputLocked()
      }
    }
    AsyncFunction("setSpeaker") { id: Int, enabled: Boolean ->
      synchronized(lock) {
        val route = routing
        if (activeId != id || route == null) false
        else runCatching {
          if (route.refresh(true) == "system" || !route.select(enabled)) false
          else {
            reportRoute(route, false)
            // Some OEMs confirm the selection after the initial return.
            main.postDelayed({ reportRoute(route, false) }, 700)
            true
          }
        }.getOrDefault(false)
      }
    }
    Function("enqueue") { id: Int, base64: String ->
      if (activeId == id && base64.isNotEmpty() && !enqueuePcm(id, base64)) {
        fail(id, "PLAYBACK")
      }
    }
    Function("enqueueTracked") { id: Int, base64: String -> enqueuePcm(id, base64) }
    Function("playedFrames") { id: Int ->
      synchronized(lock) {
        (outputForLocked(id)?.playedFrames() ?: UNKNOWN_PLAYED_FRAMES).toDouble()
      }
    }
    Function("interrupt") { id: Int ->
      synchronized(lock) {
        outputForLocked(id)?.interrupt()
      }
      Unit
    }
    Function("interruptAndGetPlayedFrames") { id: Int ->
      synchronized(lock) {
        (outputForLocked(id)?.interruptAndGetPlayedFrames() ?: UNKNOWN_PLAYED_FRAMES).toDouble()
      }
    }
    AsyncFunction("close") { id: Int ->
      synchronized(lock) {
        if (activeId == id) closeLocked()
      }
    }
    OnActivityEntersBackground {
      synchronized(lock) {
        background = true
        reader.stop()
        if (activeId != 0) fail(activeId, "BACKGROUND")
      }
    }
    OnActivityEntersForeground { synchronized(lock) { background = false } }
    OnDestroy {
      reader.destroy()
      synchronized(lock) { closeLocked() }
    }
  }

  private fun outputForLocked(id: Int): CallOutput? = if (id != 0 && activeId == id) output else null

  private fun enqueuePcm(id: Int, base64: String): Boolean {
    if (id == 0 || activeId != id || base64.isEmpty()) return false
    val data = runCatching { Base64.decode(base64, Base64.NO_WRAP) }.getOrNull() ?: return false
    if (data.isEmpty() || data.size % 2 != 0) return false
    return synchronized(lock) { outputForLocked(id)?.enqueue(data) == true }
  }

  private fun resolveCachedApkFile(ctx: Context, rawUri: String): File? {
    val trimmed = rawUri.trim()
    if (trimmed.isEmpty()) return null
    val path = runCatching {
      val parsed = Uri.parse(trimmed)
      when (parsed.scheme?.lowercase()) {
        "file" -> parsed.path
        null, "" -> trimmed
        else -> null
      }
    }.getOrNull() ?: return null
    val file = runCatching { File(path).canonicalFile }.getOrNull() ?: return null
    if (!file.isFile || !file.name.endsWith(".apk", ignoreCase = true)) return null
    val allowedRoots = listOfNotNull(
      runCatching { ctx.cacheDir.canonicalFile }.getOrNull(),
      runCatching { ctx.filesDir.canonicalFile }.getOrNull()
    )
    if (allowedRoots.none { root -> file.path.startsWith(root.path + File.separator) }) {
      return null
    }
    return file
  }

  private fun fail(id: Int, code: String) {
    synchronized(lock) {
      if (id == 0 || id != activeId) return
      closeLocked()
    }
    sendEvent("onAudioFailure", mapOf("id" to id, "code" to code))
  }

  private fun reportRoute(route: CallRouting, checkDevices: Boolean) {
    synchronized(lock) {
      if (routing !== route || activeId == 0) return
      val state = runCatching { route.refresh(checkDevices) }.getOrDefault("system")
      sendEvent("onOutputChange", mapOf("id" to activeId, "data" to state))
    }
  }

  @Suppress("DEPRECATION")
  private fun openOutputLocked() {
    val context = requireNotNull(appContext.reactContext)
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    // The same AudioManager serves consecutive calls. A late focus loss from a
    // prior call must not close the current one, including after mute/unmute.
    val owner = Any()
    val listener = AudioManager.OnAudioFocusChangeListener { change ->
      if (change < 0) main.post {
        synchronized(lock) {
          if (focusOwner === owner && activeId != 0) fail(activeId, "INTERRUPTED")
        }
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .setOnAudioFocusChangeListener(listener, main).build()
      check(audio.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
      releaseFocus = { audio.abandonAudioFocusRequest(request) }
    } else {
      check(audio.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL,
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
      releaseFocus = { audio.abandonAudioFocus(listener) }
    }
    focusOwner = owner
    manager = audio
    previousMode = audio.mode
    audio.mode = AudioManager.MODE_IN_COMMUNICATION
    val route = CallRouting(audio, main, ::reportRoute)
    routing = route
    runCatching { route.open() } // Keep system routing on devices without manual selection.
    output = CallOutput(attributes) { source ->
      main.post {
        synchronized(lock) { if (output === source) fail(activeId, "PLAYBACK") }
      }
    }
  }

  @SuppressLint("MissingPermission") // permission is requested through expo-audio before startInput
  private fun openInputLocked(id: Int) {
    val channel = AudioFormat.CHANNEL_IN_MONO
    val format = AudioFormat.ENCODING_PCM_16BIT
    val minBytes = AudioRecord.getMinBufferSize(INPUT_RATE, channel, format)
    check(minBytes > 0)
    val mic = AudioRecord.Builder()
      .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
      .setAudioFormat(AudioFormat.Builder().setSampleRate(INPUT_RATE)
        .setEncoding(format).setChannelMask(channel).build())
      .setBufferSizeInBytes(maxOf(minBytes * 2, FRAME_BYTES * 4)).build()
    input = mic
    inputOwnedByThread = false
    check(mic.state == AudioRecord.STATE_INITIALIZED)
    // Some vendors implement these inside VOICE_COMMUNICATION and reject extra effects.
    listOf(
      runCatching { AcousticEchoCanceler.create(mic.audioSessionId) }.getOrNull(),
      runCatching { NoiseSuppressor.create(mic.audioSessionId) }.getOrNull()
    ).filterNotNull().forEach { effect ->
      effects.add(effect)
      runCatching { effect.enabled = true }
    }
    mic.startRecording()
    check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
    val threadEffects = effects.toList()
    effects.clear()
    inputOwnedByThread = true
    thread(name = "Qingyu-Mic", isDaemon = true) {
      val bytes = ByteArray(FRAME_BYTES)
      try {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        while (input === mic && id == activeId) {
          val n = mic.read(bytes, 0, bytes.size, AudioRecord.READ_BLOCKING)
          if (input !== mic || activeId != id) break
          check(n > 0)
          sendEvent("onPcm", mapOf("id" to id,
            "data" to Base64.encodeToString(bytes, 0, n, Base64.NO_WRAP)))
        }
      } catch (_: Exception) {
        if (input === mic && id == activeId) fail(id, "CAPTURE")
      } finally {
        runCatching { mic.stop() }
        threadEffects.forEach { runCatching { it.release() } }
        runCatching { mic.release() }
      }
    }
  }

  private fun stopInputLocked() {
    val mic = input
    val ownedByThread = inputOwnedByThread
    input = null
    inputOwnedByThread = false
    runCatching { mic?.stop() }
    if (!ownedByThread) {
      effects.forEach { runCatching { it.release() } }
      effects.clear()
      runCatching { mic?.release() }
    }
  }

  @Suppress("DEPRECATION")
  private fun closeLocked() {
    activeId = 0
    stopInputLocked()
    output?.release()
    output = null
    val audio = manager
    manager = null
    routing?.close()
    routing = null
    focusOwner = null
    if (audio != null) runCatching { audio.mode = previousMode }
    runCatching { releaseFocus?.invoke() }
    releaseFocus = null
  }
}

/** One track for the entire call. A bounded writer handles partial writes off the JS thread. */
private class CallOutput(attributes: AudioAttributes, onError: (CallOutput) -> Unit) {
  private class Frame(val bytes: ByteArray, val epoch: Int)
  private val queue = LinkedBlockingQueue<Frame>(4096)
  private val pending = AtomicInteger()
  @Volatile private var epoch = 0
  @Volatile private var released = false
  private val track: AudioTrack
  // Playback counters are read or changed only while holding the track lock.
  private var writtenBytes = 0L
  private var lastPlayedFrames = 0L
  private var playbackHeadValid = true
  private val writer: Thread

  init {
    val channel = AudioFormat.CHANNEL_OUT_MONO
    val format = AudioFormat.ENCODING_PCM_16BIT
    val size = AudioTrack.getMinBufferSize(OUTPUT_RATE, channel, format)
    check(size > 0)
    track = AudioTrack.Builder().setAudioAttributes(attributes).setAudioFormat(
      AudioFormat.Builder().setEncoding(format).setSampleRate(OUTPUT_RATE)
        .setChannelMask(channel).build()
    ).setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(size * 2, OUTPUT_RATE / 5)).build()
    if (track.state != AudioTrack.STATE_INITIALIZED) {
      track.release()
      error("PCM playback unavailable")
    }
    writer = thread(name = "Qingyu-Speaker", isDaemon = true) {
      try {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        while (!released) {
          val frame = queue.take()
          pending.addAndGet(-frame.bytes.size)
          var offset = 0
          while (!released && frame.epoch == epoch && offset < frame.bytes.size) {
            val n = synchronized(track) {
              if (released || frame.epoch != epoch) return@synchronized 0
              if (track.playState != AudioTrack.PLAYSTATE_PLAYING) track.play()
              val written = track.write(frame.bytes, offset, frame.bytes.size - offset, AudioTrack.WRITE_NON_BLOCKING)
              if (written > 0) writtenBytes += written.toLong()
              written
            }
            check(n >= 0)
            if (n == 0) Thread.sleep(4) else offset += n
          }
        }
      } catch (_: Exception) {
        if (!released) onError(this)
      }
    }
  }

  fun enqueue(bytes: ByteArray): Boolean {
    if (released || pending.get() + bytes.size > MAX_QUEUE_BYTES) return false
    pending.addAndGet(bytes.size)
    if (queue.offer(Frame(bytes, epoch))) return true
    pending.addAndGet(-bytes.size)
    return false
  }

  fun playedFrames(): Long = synchronized(track) { playedFramesLocked() }

  private fun playedFramesLocked(): Long {
    if (released || !playbackHeadValid) return UNKNOWN_PLAYED_FRAMES
    if (writtenBytes == 0L) return 0L
    val frames = runCatching { track.playbackHeadPosition.toLong() and 0xffff_ffffL }
      .getOrDefault(UNKNOWN_PLAYED_FRAMES)
    // A route or device can report a reset or an unusable counter. Do not claim
    // those frames were played, and wait for a clean flush before tracking again.
    if (frames < lastPlayedFrames || frames > writtenBytes / 2) {
      playbackHeadValid = false
      return UNKNOWN_PLAYED_FRAMES
    }
    lastPlayedFrames = frames
    return frames
  }

  fun interrupt() {
    interruptAndGetPlayedFrames()
  }

  fun interruptAndGetPlayedFrames(): Long = synchronized(track) {
    epoch++
    val paused = runCatching {
      if (track.playState == AudioTrack.PLAYSTATE_PLAYING) track.pause()
      track.playState != AudioTrack.PLAYSTATE_PLAYING
    }.getOrDefault(false)
    val frames = if (paused) playedFramesLocked() else UNKNOWN_PLAYED_FRAMES
    val flushed = runCatching { track.flush() }.isSuccess
    while (true) {
      val removed = queue.poll() ?: break
      pending.addAndGet(-removed.bytes.size)
    }
    writtenBytes = 0L
    lastPlayedFrames = 0L
    playbackHeadValid = paused && flushed
    if (playbackHeadValid) frames else UNKNOWN_PLAYED_FRAMES
  }

  fun release() {
    released = true
    writer.interrupt()
    interrupt()
    synchronized(track) { runCatching { track.release() } }
  }
}
