import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';

const MANGADEX_API_ORIGIN = 'https://api.mangadex.org';
const MANGADEX_ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const MANGADEX_PUBLIC_PATH = new RegExp(`^/(?:manga|manga/${MANGADEX_ID}/feed|at-home/server/${MANGADEX_ID})/?$`, 'i');

/** MangaDex's public API is reached through the Expo backend in local Web development. */
export function resolveMangaDexDevApiUrl(input: string, request?: RequestInit): string | undefined {
  if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
  if (typeof __DEV__ === 'undefined' || !__DEV__) return undefined;
  const location = window.location;
  if (!location || !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) return undefined;
  if ((request?.method ?? 'GET').toUpperCase() !== 'GET' || request?.credentials === 'include') return undefined;
  let target: URL;
  try {
    target = new URL(input);
  } catch {
    return undefined;
  }
  if (
    target.origin !== MANGADEX_API_ORIGIN || !MANGADEX_PUBLIC_PATH.test(target.pathname) ||
    hasSensitiveCredentialsInUrl(input) || target.hash
  ) return undefined;
  const headers = new Headers(request?.headers);
  if (headers.has('authorization') || headers.has('cookie')) return undefined;

  return `${location.origin}/__dev_opds_proxy?url=${encodeURIComponent(target.href)}`;
}
