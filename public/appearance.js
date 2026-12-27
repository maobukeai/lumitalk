// 浏览器在应用脚本下载期间显示上次保存的图标，受限存储环境保留默认图。
try {
  const prefs = JSON.parse(localStorage.getItem('lumitalk.v4.reader_prefs.v1') || '{}');
  const backgrounds = {
    iris: ['#F7F5FF', '#110F20'], classic: ['#FAF8F4', '#0A0B0E'],
    mint: ['#F2FAF8', '#081719'], sky: ['#F4F8FF', '#0A1326'],
    coral: ['#FFF6F4', '#1E101A'], twilight: ['#F3F5FC', '#090D21'],
  };
  const valid = key => typeof key === 'string' && Object.prototype.hasOwnProperty.call(backgrounds, key);
  const preset = valid(prefs.uiPreset) ? prefs.uiPreset : 'iris';
  const icon = valid(prefs.uiIcon) ? prefs.uiIcon : preset;
  const boot = document.getElementById('qingyu-boot');
  const dark = prefs.uiTheme === 'obsidian';
  if (boot) {
    const color = backgrounds[preset][dark ? 1 : 0];
    document.documentElement.style.setProperty('--qy-canvas', color);
    boot.style.backgroundColor = color;
    document.head.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    if (dark) boot.querySelector('a').style.color = '#EEE9FF';
    if (icon !== 'iris') {
      const mark = '/styles/' + icon + '.svg';
      boot.querySelector('img').src = mark;
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.setAttribute('href', mark);
      document.head.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', '/styles/' + icon + '.png');
    }
  }
} catch {
  // 用户可能在隐私模式中禁用 localStorage。
}
