// Expo's template signs release builds with its shared debug key by default.
// Leave production variants unsigned for an explicit, separate signing step.
// A CI service that has provisioned its own signing config can still use it.
const { withAppBuildGradle } = require('expo/config-plugins');

function unsignedRelease(contents) {
  const release = /(\bbuildTypes\s*\{[\s\S]*?\brelease\s*\{)([^{}]*)(\})/;
  const match = contents.match(release);
  if (!match) throw new Error('Cannot identify Android release block. Review the Expo template before packaging.');
  const body = match[2].replace(/^(\s*)signingConfig\s+signingConfigs\.debug\s*$/m, '$1signingConfig null');
  if (body.includes('signingConfigs.debug')) throw new Error('Refusing to use a debug key for release.');
  return contents.replace(release, (_match, start, _body, end) => start + body + end);
}

module.exports = config => withAppBuildGradle(config, mod => {
  mod.modResults.contents = unsignedRelease(mod.modResults.contents);
  return mod;
});
module.exports.unsignedRelease = unsignedRelease;
