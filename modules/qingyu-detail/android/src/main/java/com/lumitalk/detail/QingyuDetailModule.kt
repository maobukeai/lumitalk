package com.lumitalk.detail

import android.os.Build
import android.view.View
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Keep API 33-only classes out of the module loader on older phones. */
class QingyuDetailModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QingyuDetail")

    AsyncFunction("attach") { tag: Int, ticket: Int, video: Boolean ->
      if (Build.VERSION.SDK_INT < 33) return@AsyncFunction false
      val root = appContext.currentActivity?.findViewById<View>(tag) ?: return@AsyncFunction false
      runCatching { DetailSurface.attach(root, ticket, video) }.getOrDefault(false)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("detach") { ticket: Int ->
      if (Build.VERSION.SDK_INT >= 33) DetailSurface.detach(ticket)
    }.runOnQueue(Queues.MAIN)
  }
}
