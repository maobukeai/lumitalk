const { getDefaultConfig } = require('expo/metro-config');
const { routeDevProxyRequest } = require('./scripts/metro-dev-proxy');

const config = getDefaultConfig(__dirname);
// Expo embeds the app manifest in transformed modules. A release bump must invalidate them.
config.cacheVersion = JSON.stringify([config.cacheVersion, require('./app.json').expo]);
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
