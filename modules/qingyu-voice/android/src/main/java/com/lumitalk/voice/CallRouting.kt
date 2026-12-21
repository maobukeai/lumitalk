package com.lumitalk.voice

import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler

/**
 * The system's confirmed route is the source of truth. Never force speakerphone
 * over a newly connected accessory. Drop our override when the call ends.
 */
@Suppress("DEPRECATION")
internal class CallRouting(
  private val audio: AudioManager,
  private val main: Handler,
  private val notify: (CallRouting, Boolean) -> Unit
) {
  private val previousSpeaker = audio.isSpeakerphoneOn
  private var changed = false
  private var detach: (() -> Unit)? = null
  private var hasAccessory = false

  private val devices = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
      notify(this@CallRouting, true)
    }
    override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
      notify(this@CallRouting, true)
    }
  }

  private fun AudioDeviceInfo.accessory(): Boolean = when (type) {
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE,
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_HEARING_AID,
    AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_USB_ACCESSORY -> true
    else -> false
  }

  private fun external() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.accessory() }

  fun open() {
    hasAccessory = external()
    audio.registerAudioDeviceCallback(devices, main)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val listener = AudioManager.OnCommunicationDeviceChangedListener { notify(this, false) }
      audio.addOnCommunicationDeviceChangedListener({ main.post(it) }, listener)
      detach = { audio.removeOnCommunicationDeviceChangedListener(listener) }
    }
    if (!hasAccessory && !previousSpeaker) select(true)
  }

  fun refresh(checkDevices: Boolean): String {
    if (checkDevices) {
      val plugged = external()
      if (plugged && !hasAccessory && changed) releaseOverride(false)
      hasAccessory = plugged
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val available = audio.availableCommunicationDevices
      if (available.none { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE } ||
        available.none { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }) return "system"
      return when (audio.communicationDevice?.type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "receiver"
        null -> if (hasAccessory) "system" else if (audio.isSpeakerphoneOn) "speaker" else "receiver"
        else -> "system"
      }
    }
    if (hasAccessory || audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).none {
        it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
      }) return "system"
    return if (audio.isSpeakerphoneOn) "speaker" else "receiver"
  }

  fun select(speaker: Boolean): Boolean {
    val ok = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val type = if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
      val device = audio.availableCommunicationDevices.firstOrNull { it.type == type } ?: return false
      audio.setCommunicationDevice(device)
    } else {
      audio.isSpeakerphoneOn = speaker
      audio.isSpeakerphoneOn == speaker
    }
    if (ok) changed = true
    return ok
  }

  private fun releaseOverride(closing: Boolean) {
    if (!changed) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
    else audio.isSpeakerphoneOn = closing && previousSpeaker
    changed = false
  }

  fun close() {
    runCatching { audio.unregisterAudioDeviceCallback(devices) }
    runCatching { detach?.invoke() }
    detach = null
    runCatching { releaseOverride(true) }
  }
}
