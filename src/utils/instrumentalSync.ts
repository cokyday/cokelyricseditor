import { InstrumentalSceneMarker } from '../types/karaoke';

export interface InstrumentalSyncConfig {
  offsetSec: number;
  trimStartSec: number;
  trimEndSec?: number;
  sceneMarkers: InstrumentalSceneMarker[];
}

export interface MappedInstrumentalPosition {
  instTime: number;
  inIntroWait: boolean;
  inSceneHold: boolean;
  activeMarker: InstrumentalSceneMarker | null;
  inOutroEnded: boolean;
  shouldInstPlay: boolean;
}

/**
 * Normalize and merge overlapping scene markers sorted ascending by mainStartTime.
 */
export function normalizeSceneMarkers(
  markers: InstrumentalSceneMarker[] | undefined
): InstrumentalSceneMarker[] {
  if (!Array.isArray(markers) || markers.length === 0) return [];
  const valid = markers
    .map((m, idx) => ({
      id: m.id || `scene-${idx}`,
      label: (m.label || `Scene ${idx + 1}`).trim(),
      mainStartTime: Math.max(0, Number(m.mainStartTime) || 0),
      mainEndTime: Math.max(0, Number(m.mainEndTime) || 0),
    }))
    .filter((m) => m.mainEndTime - m.mainStartTime >= 0.05)
    .sort((a, b) => a.mainStartTime - b.mainStartTime);

  const merged: InstrumentalSceneMarker[] = [];
  for (const item of valid) {
    const prev = merged[merged.length - 1];
    if (prev && item.mainStartTime <= prev.mainEndTime + 0.01) {
      prev.mainEndTime = Math.max(prev.mainEndTime, item.mainEndTime);
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

/**
 * Compute exact instrumental target time & play/hold state for a given Main Song time.
 *
 * Sign convention:
 * - visualStart = -offsetSec (where the trimmed start of the instrumental aligns on Main Song's clock).
 *   Example: MV has a 10s intro before music starts -> offsetSec = -10 -> visualStart = +10s.
 * - While mainTime < visualStart: instrumental pauses at trimStartSec.
 * - Inside a scene marker [mainStartTime, mainEndTime]: instrumental pauses at exact beat before the scene,
 *   then resumes from that exact beat when mainTime passes mainEndTime.
 */
export function mapMainToInstrumentalTime(
  mainTime: number,
  config: InstrumentalSyncConfig,
  instDurationSec: number,
  isMainPlaying: boolean
): MappedInstrumentalPosition {
  const safeMain = Math.max(0, Number(mainTime) || 0);
  const trimStart = Math.max(0, Number(config.trimStartSec) || 0);
  const rawTrimEnd =
    typeof config.trimEndSec === 'number' && config.trimEndSec > trimStart + 0.2
      ? config.trimEndSec
      : 0;
  const effectiveEnd =
    rawTrimEnd > 0
      ? instDurationSec > 0
        ? Math.min(rawTrimEnd, instDurationSec)
        : rawTrimEnd
      : instDurationSec > 0
        ? instDurationSec
        : Number.POSITIVE_INFINITY;

  const visualStart = -(Number(config.offsetSec) || 0);
  const markers = normalizeSceneMarkers(config.sceneMarkers);

  if (safeMain < visualStart) {
    return {
      instTime: trimStart,
      inIntroWait: true,
      inSceneHold: false,
      activeMarker: null,
      inOutroEnded: false,
      shouldInstPlay: false,
    };
  }

  let pausedBefore = 0;
  for (const marker of markers) {
    const effStart = Math.max(marker.mainStartTime, visualStart);
    if (marker.mainEndTime <= effStart) continue;
    if (safeMain < effStart) break;

    if (safeMain >= effStart && safeMain < marker.mainEndTime) {
      const holdElapsed = Math.max(0, effStart - visualStart - pausedBefore);
      const holdInstTime = Math.min(effectiveEnd, trimStart + holdElapsed);
      return {
        instTime: holdInstTime,
        inIntroWait: false,
        inSceneHold: true,
        activeMarker: marker,
        inOutroEnded: holdInstTime >= effectiveEnd - 0.15,
        shouldInstPlay: false,
      };
    }

    pausedBefore += marker.mainEndTime - effStart;
  }

  const instElapsed = Math.max(0, safeMain - visualStart - pausedBefore);
  const rawInstTime = trimStart + instElapsed;

  if (Number.isFinite(effectiveEnd) && rawInstTime >= effectiveEnd - 0.15) {
    return {
      instTime: Math.max(trimStart, effectiveEnd),
      inIntroWait: false,
      inSceneHold: false,
      activeMarker: null,
      inOutroEnded: true,
      shouldInstPlay: false,
    };
  }

  return {
    instTime: rawInstTime,
    inIntroWait: false,
    inSceneHold: false,
    activeMarker: null,
    inOutroEnded: false,
    shouldInstPlay: isMainPlaying,
  };
}

/**
 * Format seconds cleanly as M:SS.xx for tabular display.
 */
export function formatCompareTime(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}
