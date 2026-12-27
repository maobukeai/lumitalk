package com.lumitalk.appearance

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen

/**
 * 桌面别名只负责启动。禁用正在运行的别名时，Android 即使保留进程也会结束
 * 该 Activity。让真正的主界面使用固定入口，切换图标时就不会退出当前页面。
 */
class LauncherActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    val splash = installSplashScreen()
    super.onCreate(savedInstanceState)
    splash.setKeepOnScreenCondition { true }
    // 只发起应用自己的启动操作。深链直接进入 MainActivity。
    startActivity(Intent(Intent.ACTION_MAIN).apply {
      setClassName(packageName, "$packageName.MainActivity")
      addCategory(Intent.CATEGORY_LAUNCHER)
      addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
    })
    finish()
  }
}
