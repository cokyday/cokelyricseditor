import type { KaraokeProject } from '../types/karaoke';

const STORAGE_KEY = 'cokesync_extracted_sessions_v2';
export const EXTRACTED_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHED_SESSIONS = 20;

export interface CachedExtractedSession {
  linkKey: string;
  mode: 'ai' | 'no-ai' | 'auto';
  format: 'romaji' | 'nihongo';
  usedLyricsGuide?: string;
  project: KaraokeProject;
  source?: string;
  hasSyncedAnchors?: boolean;
  fallbackUsed?: boolean;
  aiRefined?: boolean;
  hybridNoAiFirst?: boolean;
  aiWordDetailed?: boolean;
  audioWordTranscribed?: boolean;
  spotifyTimestampsUsed?: boolean;
  usedDuration: number;
  cachedAt: number;
}

type SessionCacheMap = Record<string, CachedExtractedSession>;

function normalizeGuideKey(guide?: string): string {
  const clean = (guide || '').trim();
  if (!clean) return 'noref';
  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return 'noref';
  return `${lines.length}:${lines[0].slice(0, 24)}:${lines[lines.length - 1].slice(-24)}`;
}

export function buildExtractedSessionKey(
  linkKey: string,
  mode: 'ai' | 'no-ai' | 'auto',
  usedLyricsGuide?: string
): string {
  return `${linkKey}|${mode}|${normalizeGuideKey(usedLyricsGuide)}`;
}

function readAllSessions(): SessionCacheMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SessionCacheMap | null;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const fresh: SessionCacheMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof v.cachedAt === 'number' &&
        now - v.cachedAt < EXTRACTED_SESSION_TTL_MS &&
        Array.isArray(v.project?.song?.lines) &&
        v.project.song.lines.length > 0
      ) {
        fresh[k] = v;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

function writeAllSessions(map: SessionCacheMap): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0))
      .slice(0, MAX_CACHED_SESSIONS);
    const trimmed = Object.fromEntries(entries);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors safely
  }
}

export function getCachedExtractedSession(
  linkKey: string,
  mode: 'ai' | 'no-ai' | 'auto',
  usedLyricsGuide?: string
): CachedExtractedSession | null {
  const key = buildExtractedSessionKey(linkKey, mode, usedLyricsGuide);
  const all = readAllSessions();
  const hit = all[key];
  if (!hit) return null;
  if (Date.now() - hit.cachedAt >= EXTRACTED_SESSION_TTL_MS) {
    delete all[key];
    writeAllSessions(all);
    return null;
  }
  return hit;
}

export function setCachedExtractedSession(
  entry: Omit<CachedExtractedSession, 'cachedAt'> & { cachedAt?: number }
): void {
  if (
    entry.fallbackUsed ||
    !Array.isArray(entry.project?.song?.lines) ||
    entry.project.song.lines.length === 0
  ) {
    return;
  }
  const key = buildExtractedSessionKey(entry.linkKey, entry.mode, entry.usedLyricsGuide);
  const all = readAllSessions();
  all[key] = {
    ...entry,
    cachedAt: entry.cachedAt || Date.now(),
  };
  writeAllSessions(all);
}
