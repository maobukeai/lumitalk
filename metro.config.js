const { getDefaultConfig } = require('expo/metro-config');
const { routeDevProxyRequest } = require('./scripts/metro-dev-proxy');

const config = getDefaultConfig(__dirname);
// Expo embeds the app manifest in transformed modules. A release bump must invalidate them.
config.cacheVersion = JSON.stringify([config.cacheVersion, require('./app.json').expo]);

// 启用 Metro inlineRequires：推迟非首屏模块的同步求值，显著降低 Android/iOS 与 Web 冷启动解析耗时
const prevGetTransformOptions = config.transformer?.getTransformOptions;
config.transformer = {
  ...(config.transformer || {}),
  async getTransformOptions(entryPoints, options, getDependenciesOf) {
    const base =
      typeof prevGetTransformOptions === 'function'
        ? await prevGetTransformOptions(entryPoints, options, getDependenciesOf)
        : {};
    return {
      ...base,
      transform: {
        ...(base?.transform || {}),
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    };
  },
};

const prevEnhance = config.server?.enhanceMiddleware;

config.server = {
  ...(config.server || {}),
  enhanceMiddleware(metroMiddleware, server) {
    const baseMiddleware =
      typeof prevEnhance === 'function'
        ? prevEnhance(metroMiddleware, server)
        : metroMiddleware;
    return (req, res, next) => {
      // 本地开发代理（/__fqapi、/__dev_opds_proxy），实现见 scripts/metro-dev-proxy.js
      if (routeDevProxyRequest(req, res)) return;
      return baseMiddleware(req, res, next);
    };
  },
};

module.exports = config;
