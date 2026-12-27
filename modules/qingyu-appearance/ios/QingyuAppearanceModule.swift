import ExpoModulesCore
import UIKit

public class QingyuAppearanceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("QingyuAppearance")

    AsyncFunction("setIconAsync") { (icon: String, promise: Promise) in
      let app = UIApplication.shared
      guard app.supportsAlternateIcons else {
        promise.resolve(false)
        return
      }
      let choices = ["classic", "mint", "sky", "coral", "twilight"]
      guard icon == "iris" || choices.contains(icon) else {
        promise.reject("ERR_UNKNOWN_ICON", "Unknown app icon")
        return
      }
      let name = icon == "iris" ? nil : "Qingyu" + icon.capitalized
      if app.alternateIconName == name {
        promise.resolve(true)
        return
      }
      app.setAlternateIconName(name) { error in
        if let error {
          promise.reject("ERR_SET_ICON", error.localizedDescription)
        } else {
          promise.resolve(true)
        }
      }
    }.runOnQueue(.main)
  }
}
