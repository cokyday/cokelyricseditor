export function getLocalFilePath(file: File | null | undefined): string {
  if (!file) return '';
  try {
    const bridge = (window as any)?.desktopBridge;
    if (bridge && typeof bridge.getPathForFile === 'function') {
      const resolved = bridge.getPathForFile(file);
      if (typeof resolved === 'string' && resolved.trim()) {
        return resolved.trim();
      }
    }
    const legacyPath = (file as any)?.path;
    if (typeof legacyPath === 'string' && legacyPath.trim()) {
      return legacyPath.trim();
    }
  } catch {
    // Ignore unsupported environment
  }
  return '';
}

export function extractYouTubeIdFromUrl(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  if (!/(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(trimmed)) return null;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = url.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      const markerIdx = parts.findIndex((p) => ['shorts', 'embed', 'live', 'v'].includes(p));
      if (markerIdx !== -1 && parts[markerIdx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
        return parts[markerIdx + 1];
      }
    }
  } catch {
    // fallback regex
  }
  const match = trimmed.match(
    /(?:youtu\.be\/|(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/|v\/))([a-zA-Z0-9_-]{11})/i
  );
  return match ? match[1] : null;
}

export function extractSpotifyTrackIdFromUrl(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  if (!/spotify\.com/i.test(trimmed)) return null;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    const host = url.hostname.toLowerCase();
    if (host === 'spotify.com' || host.endsWith('.spotify.com')) {
      const parts = url.pathname.split('/').filter(Boolean);
      const trackIdx = parts.findIndex((p) => p.toLowerCase() === 'track');
      if (trackIdx !== -1 && parts[trackIdx + 1] && /^[a-zA-Z0-9]{22}$/.test(parts[trackIdx + 1])) {
        return parts[trackIdx + 1];
      }
    }
  } catch {
    // fallback regex
  }
  const m = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})/i);
  return m ? m[1] : null;
}

export function isSpotifyShortLinkUrl(input: string): boolean {
  return /^https?:\/\/(?:spotify\.link|spoti\.fi)\/[a-zA-Z0-9]+/i.test((input || '').trim());
}

export function isValidDirectHttpUrl(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.toString();
    }
  } catch {
    // not a valid URL
  }
  return null;
}

export function extractFileNameFromUrl(urlStr: string): string {
  try {
    const url = new URL(urlStr);
    const parts = url.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return decodeURIComponent(last);
  } catch {
    // ignore
  }
  return '';
}

export async function tryAutoLoadSavedLocalAudio(
  savedPath: string,
  expectedFileName?: string
): Promise<{ file: File; objectUrl: string; resolvedPath: string } | null> {
  const trimmed = (savedPath || '').trim();
  if (!trimmed) return null;

  try {
    const checkRes = await fetch(`/api/local-audio/check?path=${encodeURIComponent(trimmed)}`);
    if (!checkRes.ok) return null;
    const checkData = await checkRes.json().catch(() => null);
    if (!checkData?.exists || !checkData?.resolvedPath) return null;

    const streamRes = await fetch(`/api/local-audio/stream?path=${encodeURIComponent(checkData.resolvedPath)}`);
    if (!streamRes.ok) return null;

    const blob = await streamRes.blob();
    if (!blob || blob.size === 0) return null;

    const fileName = checkData.fileName || expectedFileName || 'audio-track.mp3';
    const file = new File([blob], fileName, {
      type: blob.type || 'audio/mpeg',
    });
    const objectUrl = URL.createObjectURL(file);
    return {
      file,
      objectUrl,
      resolvedPath: checkData.resolvedPath,
    };
  } catch {
    return null;
  }
}
