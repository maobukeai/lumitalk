package com.lumitalk.voice

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import expo.modules.kotlin.Promise

/** One local engine. Android's default language can silently pick a network voice,
 * so enumerate, set and check the installed voice on this very instance. */
internal class LocalReader {
  private val main = Handler(Looper.getMainLooper())
  private var engine: TextToSpeech? = null
  private var ready = false
  private var epoch = 0
  private val waiting = mutableListOf<(TextToSpeech?) -> Unit>()
  private var current: Pair<String, Promise>? = null

  private fun ensure(context: Context?, task: (TextToSpeech?) -> Unit) {
    if (ready || context == null) return task(engine)
    waiting.add(task)
    if (engine != null) return
    val ticket = ++epoch
    fun complete(ok: Boolean) {
      if (ticket != epoch || ready) return
      ready = ok
      if (!ok) {
        epoch++
        runCatching { engine?.shutdown() }
        engine = null
      }
      val callbacks = waiting.toList()
      waiting.clear()
      callbacks.forEach { it(engine) }
    }
    try {
      engine = TextToSpeech(context.applicationContext) { status ->
        main.post { complete(status == TextToSpeech.SUCCESS) }
      }
      main.postDelayed({ complete(false) }, 7000)
    } catch (_: Exception) {
      complete(false)
    }
  }

  private fun installed(tts: TextToSpeech?): List<Voice> = runCatching {
    tts?.voices.orEmpty().filter {
      val language = it.locale.language.lowercase()
      (language == "zh" || language == "cmn") &&
        !it.isNetworkConnectionRequired &&
        !it.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) &&
        it.quality >= Voice.QUALITY_HIGH &&
        !Regex("espeak|compact|robot|network|online|pico|flite|ekho", RegexOption.IGNORE_CASE)
          .containsMatchIn(it.name)
    }.sortedWith(compareByDescending<Voice> { it.locale.country == "CN" }
      .thenByDescending { it.quality }.thenBy { it.name })
  }.getOrDefault(emptyList())

  fun list(context: Context?, promise: Promise) {
    main.post { ensure(context) { tts -> promise.resolve(installed(tts).map { it.name }) } }
  }

  fun speak(context: Context?, id: String, text: String, voiceId: String, rate: Double, promise: Promise) {
    main.post {
      stopCurrent()
      current = id to promise
      ensure(context) { tts ->
        if (current?.first != id) return@ensure
        val voices = installed(tts)
        val voice = voices.find { it.name == voiceId } ?: voices.firstOrNull()
        if (tts == null || voice == null) {
          finish(id, "unavailable")
          return@ensure
        }
        val spoken = runCatching {
          if (tts.setVoice(voice) != TextToSpeech.SUCCESS || tts.voice?.name != voice.name ||
            tts.voice?.isNetworkConnectionRequired != false) return@runCatching false
          tts.setSpeechRate(rate.toFloat().coerceIn(0.75f, 1.6f))
          tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
              main.post { finish(utteranceId, "done") }
            }
            @Deprecated("Android legacy callback")
            override fun onError(utteranceId: String?) {
              main.post { finish(utteranceId, "error") }
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
              main.post { finish(utteranceId, "error") }
            }
            override fun onStop(utteranceId: String?, interrupted: Boolean) {
              main.post { finish(utteranceId, "cancelled") }
            }
          })
          tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS
        }.getOrDefault(false)
        if (!spoken) finish(id, "error")
        else main.postDelayed({ if (current?.first == id) stopCurrent() }, 30_000L + text.length * 900L)
      }
    }
  }

  private fun finish(id: String?, result: String) {
    val active = current ?: return
    if (active.first != id) return
    current = null
    active.second.resolve(result)
  }

  private fun stopCurrent() {
    val id = current?.first ?: return
    finish(id, "cancelled")
    runCatching { engine?.stop() }
  }

  fun stop(id: String? = null) {
    main.post { if (id == null || current?.first == id) stopCurrent() }
  }

  fun destroy() {
    main.post {
      stopCurrent()
      epoch++
      runCatching { engine?.shutdown() }
      engine = null
      ready = false
      val callbacks = waiting.toList()
      waiting.clear()
      callbacks.forEach { it(null) }
    }
  }
}
