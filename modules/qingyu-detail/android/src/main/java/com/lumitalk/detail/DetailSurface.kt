package com.lumitalk.detail

import android.annotation.TargetApi
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.os.PowerManager
import android.os.SystemClock
import android.view.Choreographer
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import java.lang.ref.WeakReference

/**
 * Filter only the visible content's RenderNode. Keep controls and text outside the
 * video surface, with no bitmap readbacks or changes to the decoder/standby queue.
 */
@TargetApi(33)
internal object DetailSurface {
  private const val AGSL = """
    uniform shader source;
    uniform float amount;
    half4 main(float2 p) {
      half4 c = source.eval(p);
      if (c.a < 0.999) return c;
      half3 a = source.eval(p - float2(1,0)).rgb;
      half3 b = source.eval(p + float2(1,0)).rgb;
      half3 d = source.eval(p - float2(0,1)).rgb;
      half3 e = source.eval(p + float2(0,1)).rgb;
      half3 lo = min(c.rgb, min(min(a,b),min(d,e)));
      half3 hi = max(c.rgb, max(max(a,b),max(d,e)));
      half3 y = half3(0.2126,0.7152,0.0722);
      float edge = dot(hi-lo,y);
      float gain = amount * smoothstep(0.018,0.11,edge) * (1.0 - 0.68*smoothstep(0.4,0.9,edge));
      float fine = dot(c.rgb - 0.25*(a+b+d+e),y);
      return half4(clamp(c.rgb + clamp(fine*gain,-0.053,0.053),lo,hi), c.a);
    }
  """
  private fun filter(gain: Float): RenderEffect {
    val shader = RuntimeShader(AGSL)
    shader.setFloatUniform("amount", gain)
    return RenderEffect.createRuntimeShaderEffect(shader, "source")
  }
  private val videoEffect by lazy { filter(0.66f) }
  private val pageEffect by lazy { filter(0.85f) }
  private val active = mutableMapOf<Int, Binding>()
  private var retryAfter = 0L

  private fun texture(root: View): TextureView? {
    if (root is TextureView) return root
    if (root is ViewGroup) for (i in 0 until root.childCount) {
      texture(root.getChildAt(i))?.let { return it }
    }
    return null
  }

  fun attach(root: View, id: Int, video: Boolean): Boolean {
    if (SystemClock.uptimeMillis() < retryAfter) return false
    val target = if (video) texture(root) ?: return false else root
    if (!target.isAttachedToWindow || !target.isHardwareAccelerated || !target.isShown ||
      target.width <= 0 || target.height <= 0 || target.width.toLong() * target.height > 4_300_000 ||
      maxOf(target.width, target.height) > 4096) return false
    val power = target.context.getSystemService(PowerManager::class.java) ?: return false
    if (power.isPowerSaveMode || power.currentThermalStatus >= PowerManager.THERMAL_STATUS_MODERATE) return false
    val effect = if (video) videoEffect else pageEffect
    // A standby TextureView may be promoted before the last JS cleanup was queued.
    active.filterValues { it.view.get() === target }.keys.forEach { detach(it) }
    detach(id)
    target.setRenderEffect(effect)
    val binding = Binding(id, target, power)
    active[id] = binding
    target.addOnAttachStateChangeListener(binding)
    if (video) binding.watch()
    return true
  }

  fun detach(id: Int) {
    val binding = active.remove(id) ?: return
    binding.stop()
  }

  private class Binding(val id: Int, target: View, val power: PowerManager) :
    View.OnAttachStateChangeListener, Choreographer.FrameCallback {
    val view = WeakReference(target)
    var last = 0L
    var count = 0
    var slow = 0
    private val clock = Choreographer.getInstance()
    private val check = Runnable { watch() }

    fun watch() {
      last = 0L
      count = 0
      slow = 0
      clock.postFrameCallback(this)
    }
    override fun doFrame(time: Long) {
      val v = view.get()
      if (v == null || !v.isAttachedToWindow || !v.isShown || !v.hasWindowFocus()) {
        detach(id)
        return
      }
      if (last != 0L && time - last > 34_000_000) slow++
      last = time
      count++
      if (slow >= 3 || (count == 1 && (power.isPowerSaveMode ||
        power.currentThermalStatus >= PowerManager.THERMAL_STATUS_MODERATE))) {
        retryAfter = SystemClock.uptimeMillis() + 30_000
        detach(id)
      } else if (count < 28) clock.postFrameCallback(this)
      else v.postDelayed(check, 2500)
    }
    fun stop() {
      clock.removeFrameCallback(this)
      view.get()?.let {
        it.removeCallbacks(check)
        it.removeOnAttachStateChangeListener(this)
        it.setRenderEffect(null)
      }
    }
    override fun onViewAttachedToWindow(v: View) = Unit
    override fun onViewDetachedFromWindow(v: View) = detach(id)
  }
}
