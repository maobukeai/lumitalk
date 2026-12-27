const fs = require('node:fs/promises');
const path = require('node:path');
const {
  AndroidConfig, IOSConfig, withAndroidManifest, withDangerousMod, withXcodeProject,
} = require('expo/config-plugins');

const styles = require('../src/theme/presetData.json');
const keys = Object.keys(styles);
const alternates = keys.filter(key => key !== 'iris');
const title = key => key[0].toUpperCase() + key.slice(1);
const aliasName = key => '.Launcher' + title(key);
const appleName = key => 'Qingyu' + title(key);
const launcherActivity = 'com.lumitalk.appearance.LauncherActivity';
const action = 'android.intent.action.MAIN';
const category = 'android.intent.category.LAUNCHER';

function configureAliases(manifest) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const main = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
  // MainActivity 继续处理深链。只迁移桌面入口，永远不禁用承载路由的 Activity。
  main['intent-filter'] = (main['intent-filter'] ?? []).filter(filter =>
    !(filter.action?.some(a => a.$['android:name'] === action) &&
      filter.category?.some(c => c.$['android:name'] === category)));
  // Android 会关闭以已禁用别名创建的 Activity。入口短暂转交启动屏，
  // 让常驻界面与最近任务使用稳定的 MainActivity。
  app.activity = [
    ...app.activity.filter(a => a.$['android:name'] !== launcherActivity),
    { $: {
      'android:name': launcherActivity,
      'android:exported': 'false',
      'android:theme': main.$['android:theme'] ?? '@style/Theme.App.SplashScreen',
      'android:relinquishTaskIdentity': 'true',
    } },
  ];
  const names = keys.map(aliasName);
  app['activity-alias'] = [
    ...(app['activity-alias'] ?? []).filter(a => !names.includes(a.$['android:name'])),
    ...keys.map(key => ({
      $: {
        'android:name': aliasName(key),
        'android:enabled': key === 'iris' ? 'true' : 'false',
        'android:exported': 'true',
        'android:icon': key === 'iris' ? '@mipmap/ic_launcher' : '@mipmap/qy_' + key,
        'android:label': '@string/app_name',
        'android:targetActivity': launcherActivity,
      },
      'intent-filter': [{
        action: [{ $: { 'android:name': action } }],
        category: [{ $: { 'android:name': category } }],
      }],
    })),
  ];
  return manifest;
}

async function androidResources(projectRoot, res) {
  const file = (dir, name) => path.join(res, dir, name);
  for (const folder of ['mipmap-xxxhdpi', 'mipmap-anydpi-v26', 'drawable-xxxhdpi', 'values-v31', 'raw']) {
    await fs.mkdir(path.join(res, folder), { recursive: true });
  }
  for (const key of alternates) {
    const src = path.join(projectRoot, 'assets', 'brand', 'presets', key);
    const id = 'qy_' + key;
    await fs.copyFile(path.join(projectRoot, 'public', 'styles', key + '.png'),
      file('mipmap-xxxhdpi', id + '.png'));
    for (const layer of ['background', 'adaptive', 'splash', 'monochrome']) {
      await fs.copyFile(path.join(src, layer + '.png'),
        file('drawable-xxxhdpi', id + '_' + layer + '.png'));
    }
    await fs.writeFile(file('mipmap-anydpi-v26', id + '.xml'), `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@drawable/${id}_background"/>
  <foreground android:drawable="@drawable/${id}_adaptive"/>
  <monochrome android:drawable="@drawable/${id}_monochrome"/>
</adaptive-icon>
`);
  }

  await fs.writeFile(file('values-v31', 'qingyu_launch.xml'), androidLaunchThemes());
  await fs.writeFile(file('raw', 'qingyu_keep.xml'),
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="@style/QyLaunch_*"/>\n');
}

// Android 12+ 会在进程启动前绘制系统启动图。名称需跨版本稳定，支持任意图标与配色的组合。
function androidLaunchThemes() {
  const themes = [];
  for (const preset of keys) {
    for (const mode of ['dawn', 'obsidian']) {
      const dark = mode === 'obsidian';
      const bg = dark ? styles[preset].night.canvas : preset === 'iris' ? '#F7F5FF' : styles[preset].canvas;
      for (const key of keys) {
        const logo = key === 'iris' ? 'splashscreen_logo' : 'qy_' + key + '_splash';
        themes.push(`  <style name="QyLaunch_${preset}_${mode}_${key}" parent="Theme.App.SplashScreen">
    <item name="android:windowSplashScreenBackground">${bg}</item>
    <item name="android:windowSplashScreenAnimatedIcon">@drawable/${logo}</item>
    <item name="android:windowLightStatusBar">${!dark}</item>
    <item name="android:windowLightNavigationBar">${!dark}</item>
  </style>`);
      }
    }
  }
  return '<resources>\n' + themes.join('\n') + '\n</resources>\n';
}

async function iosResources(projectRoot, assets) {
  for (const key of alternates) {
    const dir = path.join(assets, appleName(key) + '.appiconset');
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(path.join(projectRoot, 'assets', 'brand', 'presets', key, 'icon.png'),
      path.join(dir, 'icon.png'));
    await fs.writeFile(path.join(dir, 'Contents.json'), JSON.stringify({
      images: [{ filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { version: 1, author: 'expo' },
    }, null, 2));
  }
}

function withAppearanceIcons(config) {
  config = withAndroidManifest(config, mod => {
    mod.modResults = configureAliases(mod.modResults);
    return mod;
  });
  config = withDangerousMod(config, ['android', async mod => {
    const { projectRoot, platformProjectRoot } = mod.modRequest;
    await androidResources(projectRoot, path.join(platformProjectRoot, 'app/src/main/res'));
    return mod;
  }]);
  config = withDangerousMod(config, ['ios', async mod => {
    const { projectRoot } = mod.modRequest;
    await iosResources(projectRoot, path.join(IOSConfig.Paths.getSourceRoot(projectRoot), 'Images.xcassets'));
    return mod;
  }]);
  return withXcodeProject(config, mod => {
    const project = mod.modResults;
    const target = project.getFirstTarget().firstTarget;
    const builds = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.buildConfigurationList);
    for (const [, build] of builds) {
      build.buildSettings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES =
        '"' + alternates.map(appleName).join(' ') + '"';
    }
    return mod;
  });
}

module.exports = withAppearanceIcons;
module.exports.configureAliases = configureAliases;
module.exports.iosResources = iosResources;
module.exports.androidResources = androidResources;
module.exports.androidLaunchThemes = androidLaunchThemes;
