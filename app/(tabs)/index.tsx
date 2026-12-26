import React, { Suspense } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
import { preloadComponent } from '../../src/components/preloadComponent';

// 两个 Web 入口共享同一个异步页面。原生端仍可同步挂载。
const home = preloadComponent(() => import('./speak').then((module) => module.default));
if (Platform.OS === 'web') void home.preload().catch(() => {});

function WebHome(): React.JSX.Element {
  return (
    <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} accessibilityLabel="正在打开对话" />}>
      <home.Component />
    </Suspense>
  );
}

export default Platform.OS === 'web' ? WebHome : (require('./speak') as typeof import('./speak')).default;
