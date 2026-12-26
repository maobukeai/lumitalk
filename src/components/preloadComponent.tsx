import React, { useState } from 'react';

/** 已预载的模块可同步挂载。保留组件类型，避免异步加载完成后播放器被重新挂载。 */
export function preloadComponent<P extends object>(load: () => Promise<React.ComponentType<P>>) {
  let resolved: React.ComponentType<P> | undefined;
  let pending: Promise<React.ComponentType<P>> | undefined;
  const preload = () => pending ??= load().then((component) => (resolved = component)).catch((error) => {
    pending = undefined;
    throw error;
  });
  const Lazy = React.lazy(async () => ({ default: await preload() }));
  function Component(props: P) {
    const [View] = useState<React.ComponentType<P>>(() => resolved ?? Lazy);
    return <View {...props} />;
  }
  return { Component, preload };
}
