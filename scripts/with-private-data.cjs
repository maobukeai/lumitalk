// A manual export is the only supported migration path. Android 12+ may allow
// direct device transfers even when allowBackup is false on some devices.
const { AndroidConfig, withAndroidManifest, withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

const domains = [
  'root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref',
];
const exclusions = domains.map(domain => `    <exclude domain="${domain}" path="."/>`).join('\n');

const rules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${exclusions}
  </cloud-backup>
  <device-transfer>
${exclusions}
  </device-transfer>
</data-extraction-rules>
`;

// Clang records __FILE__ in assertions from React Native and generated code.
// Normalize paths at compile time so crash messages and symbols don't contain
// the builder's CMake root or account name from the Gradle dependency cache.
function mapNativePaths(contents) {
  const token = '// LumiTalk native source paths';
  if (contents.includes(token)) return contents;
  const anchor = /\bdefaultConfig\s*\{/;
  if (!anchor.test(contents)) throw new Error('Missing Android defaultConfig for native path mapping.');
  const block = [
    '        ' + token,
    '        externalNativeBuild {',
    '            cmake {',
    '                def cachePath = gradle.gradleUserHomeDir.canonicalPath.replace(File.separator, "/")',
    '                def checkoutPath = rootProject.projectDir.parentFile.canonicalPath.replace(File.separator, "/")',
    '                cppFlags "-ffile-prefix-map=$cachePath=gradle", "-ffile-prefix-map=$checkoutPath=."',
    '            }',
    '        }',
  ].join('\n');
  return contents.replace(anchor, tag => tag + '\n' + block);
}

module.exports = config => {
  const mapped = withAppBuildGradle(config, mod => {
    mod.modResults.contents = mapNativePaths(mod.modResults.contents);
    return mod;
  });
  const updated = withAndroidManifest(mapped, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:allowBackup'] = 'false';
    app.$['android:fullBackupContent'] = 'false';
    app.$['android:dataExtractionRules'] = '@xml/lumitalk_private_data';
    if (process.env.EXPO_PLAY_STORE_BUILD === '1') {
      mod.modResults.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
      const perms = mod.modResults.manifest['uses-permission'] ?? [];
      const alreadyRemoved = perms.some(
        p =>
          p.$?.['android:name'] === 'android.permission.REQUEST_INSTALL_PACKAGES' &&
          p.$?.['tools:node'] === 'remove'
      );
      if (!alreadyRemoved) {
        perms.push({
          $: {
            'android:name': 'android.permission.REQUEST_INSTALL_PACKAGES',
            'tools:node': 'remove',
          },
        });
        mod.modResults.manifest['uses-permission'] = perms;
      }
    }
    return mod;
  });
  return withDangerousMod(updated, ['android', async mod => {
    const directory = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'lumitalk_private_data.xml'), rules, 'utf8');
    return mod;
  }]);
};
module.exports.rules = rules;
module.exports.mapNativePaths = mapNativePaths;
