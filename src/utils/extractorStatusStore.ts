import type { ExtractorCooldownStatus } from '../components/ExtractorStatusModal';

const STORAGE_KEY = 'cokesync_extractor_status_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MERGE_FALLBACK_MAX_AGE_MS = 6 * 60 * 60 * 1000;

type Listener = (status: ExtractorCooldownStatus | null) => void;

const listeners = new Set<Listener>();
let currentStatus: ExtractorCooldownStatus | null = readFromStorage();
let inFlightRefresh: Promise<ExtractorCooldownStatus | null> | null = null;
let lastRefreshAt = 0;

function readFromStorage(): ExtractorCooldownStatus | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExtractorCooldownStatus | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const now = Date.now();
    if (parsed.lastUpdatedAt && now - parsed.lastUpdatedAt > CACHE_TTL_MS) {
      return null;
    }
    if (parsed.active && (!parsed.cooldownUntil || parsed.cooldownUntil <= now)) {
      return {
        ...parsed,
        active: false,
        skipped: false,
        justExhausted: false,
        cooldownUntil: 0,
        remainingSeconds: 0,
      };
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeToStorage(status: ExtractorCooldownStatus | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!status) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(status));
  } catch {
    // ignore storage quota errors
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(currentStatus);
  }
}

function mergeWithPreviousQuotaIfMissing(
  incoming: ExtractorCooldownStatus,
  prev: ExtractorCooldownStatus | null
): ExtractorCooldownStatus {
  const hasIncomingQuota =
    typeof incoming.freeLimit === 'number' && typeof incoming.freeRemaining === 'number';

  if (hasIncomingQuota || incoming.active) {
    return {
      ...incoming,
      lastUpdatedAt: incoming.lastUpdatedAt || Date.now(),
    };
  }

  if (
    prev &&
    typeof prev.freeLimit === 'number' &&
    typeof prev.freeRemaining === 'number' &&
    prev.lastUpdatedAt &&
    Date.now() - prev.lastUpdatedAt < MERGE_FALLBACK_MAX_AGE_MS
  ) {
    return {
      ...incoming,
      freeLimit: prev.freeLimit,
      freeRemaining: prev.freeRemaining,
      lastUpdatedAt: prev.lastUpdatedAt,
    };
  }

  return incoming;
}

export function getSnapshotExtractorStatus(): ExtractorCooldownStatus | null {
  return currentStatus;
}

export function setGlobalExtractorStatus(next: ExtractorCooldownStatus | null): ExtractorCooldownStatus | null {
  if (!next) {
    currentStatus = null;
    writeToStorage(null);
    notifyListeners();
    return null;
  }
  const merged = mergeWithPreviousQuotaIfMissing(next, currentStatus);
  currentStatus = merged;
  writeToStorage(merged);
  notifyListeners();
  return merged;
}

export function subscribeExtractorStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function refreshGlobalExtractorStatus(force = false): Promise<ExtractorCooldownStatus | null> {
  const now = Date.now();
  if (!force && inFlightRefresh) {
    return inFlightRefresh;
  }
  if (!force && now - lastRefreshAt < 1500 && currentStatus) {
    return currentStatus;
  }

  let req: Promise<ExtractorCooldownStatus | null>;
  req = (async (): Promise<ExtractorCooldownStatus | null> => {
    try {
      const res = await fetch('/api/extractor-status', { cache: 'no-store' });
      if (!res.ok) return currentStatus;
      const json = await res.json().catch(() => null);
      if (json?.extractorCooldown) {
        lastRefreshAt = Date.now();
        return setGlobalExtractorStatus(json.extractorCooldown);
      }
      return currentStatus;
    } catch {
      return currentStatus;
    }
  })().finally(() => {
    if (inFlightRefresh === req) {
      inFlightRefresh = null;
    }
  });

  inFlightRefresh = req;
  return req;
}
