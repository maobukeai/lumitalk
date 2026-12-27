package com.lumitalk.appearance

import android.content.ComponentName
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class QingyuAppearanceModule : Module() {
  private val icons = listOf("iris", "classic", "mint", "sky", "coral", "twilight")

  override fun definition() = ModuleDefinition {
    Name("QingyuAppearance")

    AsyncFunction("setSplashAsync") { preset: String, mode: String, icon: String ->
      require(preset in icons && icon in icons && (mode == "dawn" || mode == "obsidian"))
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val activity = appContext.currentActivity ?: return@AsyncFunction false
        val name = "QyLaunch_${preset}_${mode}_${icon}"
        val id = activity.resources.getIdentifier(name, "style", activity.packageName)
        if (id == 0) return@AsyncFunction false
        activity.splashScreen.setSplashScreenTheme(id)
        true
      } else {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setIconAsync") { icon: String ->
      require(icon in icons) { "Unknown launcher icon" }
      val context = requireNotNull(appContext.reactContext)
      val pm = context.packageManager
      val changes = icons.mapNotNull { key ->
        val name = context.packageName + ".Launcher" + key.replaceFirstChar { it.uppercaseChar() }
        val component = ComponentName(context.packageName, name)
        val enabled = when (pm.getComponentEnabledSetting(component)) {
          PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> key == "iris"
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
          else -> false
        }
        val wanted = key == icon
        if (enabled == wanted) null else component to if (wanted) {
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } else {
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
      }
      if (changes.isNotEmpty()) {
        val flags = PackageManager.DONT_KILL_APP
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.setComponentEnabledSettings(changes.map { (component, state) ->
            PackageManager.ComponentEnabledSetting(component, state, flags)
          })
        } else {
          // Android 12 及以下没有批量接口。先开启新入口，确保旧入口关闭后仍能启动。
          changes.sortedBy { it.second != PackageManager.COMPONENT_ENABLED_STATE_ENABLED }
            .forEach { (component, state) -> pm.setComponentEnabledSetting(component, state, flags) }
        }
      }
      true
    }
  }
}
