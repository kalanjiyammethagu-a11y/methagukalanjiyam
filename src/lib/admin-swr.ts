const ADMIN_CACHE_PREFIX = "mk_admin_swr:";
const DEFAULT_TTL_MS = 5 * 60 * 1000;

interface CacheEnvelope<T> {
  data: T;
  ts: number;
}

/**
 * Reads cached admin API payload from sessionStorage if within maxAgeMs.
 */
export function readAdminCache<T>(key: string, maxAgeMs = DEFAULT_TTL_MS): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${ADMIN_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || typeof parsed.ts !== "number" || Date.now() - parsed.ts > maxAgeMs) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * Stores admin API payload in sessionStorage for instant repeat tab loads.
 */
export function writeAdminCache<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    const payload: CacheEnvelope<T> = { data, ts: Date.now() };
    window.sessionStorage.setItem(`${ADMIN_CACHE_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Clears all cached admin payloads on logout or explicit invalidation.
 */
export function clearAllAdminCache(): void {
  if (typeof window === "undefined") return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(ADMIN_CACHE_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}
