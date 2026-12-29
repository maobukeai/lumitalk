package com.lumitalk.offline

import android.media.MediaCodecInfo.CodecProfileLevel
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class QingyuOfflineModule : Module() {
  private val decoders by lazy {
    MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filterNot { it.isEncoder }
  }

  override fun definition() = ModuleDefinition {
    Name("QingyuOffline")

    AsyncFunction("supportsVideoAsync") { codec: String, width: Int, height: Int, fps: Double ->
      supportsVideo(codec, width, height, fps)
    }
  }

  // 在后台线程只读系统能力表，避免为每一档创建解码器或与播放中的视频争用硬件。
  private fun supportsVideo(codec: String, width: Int, height: Int, fps: Double): Boolean {
    if (width < 1 || height < 1 || fps <= 0 || !fps.isFinite()) return false
    val fields = codec.lowercase().split('.')
    val profile = fields.getOrNull(1)?.toIntOrNull()
    val mime = when (fields[0]) {
      "avc1", "avc3" -> MediaFormat.MIMETYPE_VIDEO_AVC
      "hvc1", "hev1" -> MediaFormat.MIMETYPE_VIDEO_HEVC
      "av01" -> "video/av01"
      "vp09", "vp9" -> MediaFormat.MIMETYPE_VIDEO_VP9
      else -> return false
    }
    val required = when (mime) {
      MediaFormat.MIMETYPE_VIDEO_HEVC -> when (profile) {
        1 -> CodecProfileLevel.HEVCProfileMain
        2 -> CodecProfileLevel.HEVCProfileMain10
        else -> return false
      }
      "video/av01" -> {
        if (Build.VERSION.SDK_INT < 29 || profile != 0) return false
        when (fields.getOrNull(3)) {
          "08" -> CodecProfileLevel.AV1ProfileMain8
          "10" -> CodecProfileLevel.AV1ProfileMain10
          else -> return false
        }
      }
      MediaFormat.MIMETYPE_VIDEO_VP9 -> when (profile) {
        0 -> CodecProfileLevel.VP9Profile0
        2 -> CodecProfileLevel.VP9Profile2
        else -> return false
      }
      else -> null
    }
    return decoders.any { decoder ->
      if (decoder.supportedTypes.none { it.equals(mime, ignoreCase = true) }) return@any false
      if (required != null && Build.VERSION.SDK_INT >= 29 && !decoder.isHardwareAccelerated) return@any false
      runCatching {
        val caps = decoder.getCapabilitiesForType(mime)
        val video = caps.videoCapabilities ?: return@runCatching false
        (required == null || caps.profileLevels.any { it.profile == required }) &&
          (video.areSizeAndRateSupported(width, height, fps) ||
            (height > width && video.areSizeAndRateSupported(height, width, fps)))
      }.getOrDefault(false)
    }
  }
}
