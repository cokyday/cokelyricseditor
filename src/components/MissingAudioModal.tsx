import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Link2,
  Loader2,
  MicOff,
  Music,
  Upload,
  X,
} from 'lucide-react';
import { formatSeconds } from '../utils/audioHelpers';
import {
  extractFileNameFromUrl,
  extractSpotifyTrackIdFromUrl,
  extractYouTubeIdFromUrl,
  isSpotifyShortLinkUrl,
  isValidDirectHttpUrl,
} from '../utils/desktopFilePath';

export interface MissingAudioPromptInfo {
  targetRole?: 'main' | 'instrumental';
  projectFileName?: string;
  songTitle?: string;
  artist?: string;
  expectedFileName?: string;
  expectedLocation?: string;
  reason?: 'missing-local-file' | 'transcript-no-audio' | 'media-load-failed';
  errorDetail?: string;
}

export interface SelectedMediaUrlPayload {
  kind: 'youtube' | 'spotify' | 'direct-audio';
  url: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  spotifyCoverUrl?: string;
  audioPreviewUrl?: string;
  title?: string;
  artist?: string;
  duration?: number;
}

interface MissingAudioModalProps {
  isOpen: boolean;
  info: MissingAudioPromptInfo | null;
  onClose: () => void;
  onSelectAudioFile: (file: File) => Promise<void> | void;
  onSelectMediaUrl: (payload: SelectedMediaUrlPayload) => Promise<void> | void;
}

interface ResolvedPreviewMeta {
  provider: 'youtube' | 'spotify' | 'direct-audio';
  title: string;
  author: string;
  thumbnailUrl?: string;
  duration?: number;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  audioPreviewUrl?: string;
}

export const MissingAudioModal: React.FC<MissingAudioModalProps> = ({
  isOpen,
  info,
  onClose,
  onSelectAudioFile,
  onSelectMediaUrl,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [urlInput, setUrlInput] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [isSubmittingFile, setIsSubmittingFile] = useState<boolean>(false);
  const [isSubmittingUrl, setIsSubmittingUrl] = useState<boolean>(false);
  const [isResolvingPreview, setIsResolvingPreview] = useState<boolean>(false);
  const [previewMeta, setPreviewMeta] = useState<ResolvedPreviewMeta | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setUrlInput('');
    setIsDragOver(false);
    setIsSubmittingFile(false);
    setIsSubmittingUrl(false);
    setIsResolvingPreview(false);
    setPreviewMeta(null);
    setErrorMsg(null);
  }, [isOpen, info]);

  const trimmedUrl = urlInput.trim();
  const detectedSpotifyId = extractSpotifyTrackIdFromUrl(trimmedUrl);
  const detectedSpotifyShort = isSpotifyShortLinkUrl(trimmedUrl);
  const detectedYouTubeId =
    !detectedSpotifyId && !detectedSpotifyShort ? extractYouTubeIdFromUrl(trimmedUrl) : null;
  const detectedDirectUrl =
    !detectedSpotifyId && !detectedSpotifyShort && !detectedYouTubeId
      ? isValidDirectHttpUrl(trimmedUrl)
      : null;

  useEffect(() => {
    if (!isOpen) return;

    if (!detectedSpotifyId && !detectedSpotifyShort && !detectedYouTubeId && !detectedDirectUrl) {
      setPreviewMeta(null);
      setIsResolvingPreview(false);
      return;
    }

    let cancelled = false;
    setPreviewMeta(null);

    if (detectedSpotifyId || detectedSpotifyShort) {
      setIsResolvingPreview(true);
      fetch(`/api/resolve-song-link?url=${encodeURIComponent(trimmedUrl)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data || data.provider !== 'spotify') return;
          setPreviewMeta({
            provider: 'spotify',
            title: data.title || 'Spotify Track',
            author: data.artist || 'Spotify Artist',
            thumbnailUrl: data.thumbnailUrl || '',
            duration: Number(data.duration) || 0,
            youtubeVideoId: data.youtubeVideoId || '',
            youtubeUrl: data.youtubeUrl || '',
            spotifyTrackId: data.spotifyTrackId || detectedSpotifyId || '',
            spotifyUrl: data.spotifyUrl || trimmedUrl,
            audioPreviewUrl: data.audioPreviewUrl || '',
          });
        })
        .catch(() => {
          if (!cancelled) setPreviewMeta(null);
        })
        .finally(() => {
          if (!cancelled) setIsResolvingPreview(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (detectedYouTubeId) {
      const canonical = `https://www.youtube.com/watch?v=${detectedYouTubeId}`;
      fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`)
        .then((res) => (res.ok ? res.json() : null))
        .then((meta) => {
          if (cancelled || !meta) return;
          setPreviewMeta({
            provider: 'youtube',
            title: typeof meta.title === 'string' ? meta.title.trim() : '',
            author: typeof meta.author_name === 'string' ? meta.author_name.trim() : '',
            youtubeVideoId: detectedYouTubeId,
            youtubeUrl: canonical,
          });
        })
        .catch(() => {
          if (!cancelled) setPreviewMeta(null);
        });
      return () => {
        cancelled = true;
      };
    }

    if (detectedDirectUrl) {
      setPreviewMeta({
        provider: 'direct-audio',
        title: extractFileNameFromUrl(detectedDirectUrl) || 'Direct Audio Stream',
        author: new URL(detectedDirectUrl).hostname,
      });
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, trimmedUrl, detectedSpotifyId, detectedSpotifyShort, detectedYouTubeId, detectedDirectUrl]);

  if (!isOpen || !info) return null;

  const isWorking = isSubmittingFile || isSubmittingUrl;
  const isInstrumentalTarget = info.targetRole === 'instrumental';

  const processSelectedFile = async (file: File) => {
    setErrorMsg(null);
    setIsSubmittingFile(true);
    try {
      await onSelectAudioFile(file);
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          (isInstrumentalTarget
            ? 'Failed to load the selected instrumental file.'
            : 'Failed to load the selected song file.')
      );
    } finally {
      setIsSubmittingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processSelectedFile(file);
    }
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (isWorking) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void processSelectedFile(dropped);
    }
  };

  const handleSubmitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedUrl || isWorking) return;

    if (!detectedSpotifyId && !detectedSpotifyShort && !detectedYouTubeId && !detectedDirectUrl) {
      setErrorMsg('Please enter a valid YouTube, Spotify track, or direct audio URL (https://...).');
      return;
    }

    setErrorMsg(null);
    setIsSubmittingUrl(true);

    try {
      if (detectedSpotifyId || detectedSpotifyShort) {
        let meta =
          previewMeta?.provider === 'spotify' &&
          (!detectedSpotifyId || previewMeta.spotifyTrackId === detectedSpotifyId)
            ? previewMeta
            : null;

        if (!meta) {
          const res = await fetch(`/api/resolve-song-link?url=${encodeURIComponent(trimmedUrl)}`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.provider !== 'spotify') {
            throw new Error(data?.error || 'Could not resolve Spotify track link.');
          }
          meta = {
            provider: 'spotify',
            title: data.title || 'Spotify Track',
            author: data.artist || 'Spotify Artist',
            thumbnailUrl: data.thumbnailUrl || '',
            duration: Number(data.duration) || 0,
            youtubeVideoId: data.youtubeVideoId || '',
            youtubeUrl: data.youtubeUrl || '',
            spotifyTrackId: data.spotifyTrackId || detectedSpotifyId || '',
            spotifyUrl: data.spotifyUrl || trimmedUrl,
            audioPreviewUrl: data.audioPreviewUrl || '',
          };
        }

        const matchedYtId = meta.youtubeVideoId || '';
        const previewAudio = !matchedYtId ? meta.audioPreviewUrl || '' : '';
        if (!matchedYtId && !previewAudio) {
          throw new Error('No playable audio stream found for this Spotify track.');
        }

        await onSelectMediaUrl({
          kind: 'spotify',
          url: trimmedUrl,
          youtubeVideoId: matchedYtId,
          youtubeUrl: meta.youtubeUrl || (matchedYtId ? `https://music.youtube.com/watch?v=${matchedYtId}` : ''),
          spotifyTrackId: meta.spotifyTrackId || detectedSpotifyId || '',
          spotifyUrl: meta.spotifyUrl || trimmedUrl,
          spotifyCoverUrl: meta.thumbnailUrl || '',
          audioPreviewUrl: previewAudio,
          title: meta.title,
          artist: meta.author,
          duration: meta.duration,
        });
        return;
      }

      if (detectedYouTubeId) {
        const canonicalYtUrl = `https://www.youtube.com/watch?v=${detectedYouTubeId}`;
        await onSelectMediaUrl({
          kind: 'youtube',
          url: canonicalYtUrl,
          youtubeVideoId: detectedYouTubeId,
          youtubeUrl: canonicalYtUrl,
          title: previewMeta?.title,
          artist: previewMeta?.author,
        });
        return;
      }

      if (detectedDirectUrl) {
        await onSelectMediaUrl({
          kind: 'direct-audio',
          url: detectedDirectUrl,
          title: extractFileNameFromUrl(detectedDirectUrl),
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load song from URL.');
    } finally {
      setIsSubmittingUrl(false);
    }
  };

  const subtitleText =
    info.reason === 'media-load-failed'
      ? info.errorDetail ||
        (isInstrumentalTarget
          ? 'The saved instrumental audio or video link could not be loaded.'
          : 'The saved audio or video link could not be loaded.')
      : info.reason === 'transcript-no-audio'
        ? 'Lyrics were imported, but no song audio is attached yet.'
        : isInstrumentalTarget
          ? 'Project loaded, but the saved instrumental audio file was not found or could not be loaded automatically.'
          : 'Project lyrics loaded, but the original song file could not be loaded automatically.';

  const hasSavedAudioMetadata = Boolean(
    info.expectedFileName || info.expectedLocation || info.songTitle
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto"
      onClick={() => {
        if (!isWorking) onClose();
      }}
    >
      <div
        className="relative w-full max-w-lg bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/80">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 border rounded-xl shrink-0 ${
                isInstrumentalTarget
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
              }`}
            >
              {isInstrumentalTarget ? (
                <MicOff className="w-5 h-5" />
              ) : (
                <Music className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-white text-sm sm:text-base leading-tight">
                  {isInstrumentalTarget ? 'Instrumental Audio Not Found' : 'Song Audio Not Loaded'}
                </h3>
                {isInstrumentalTarget && (
                  <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Off-Vocal Track
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400 mt-0.5 leading-snug">
                {subtitleText}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40 shrink-0"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Saved file name & location summary read from project JSON */}
          {hasSavedAudioMetadata && (
            <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-1.5 text-xs">
              {(info.songTitle || info.artist) && (
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-zinc-500 shrink-0">Project:</span>
                  <span className="font-semibold text-zinc-100 truncate">
                    {info.songTitle || 'Untitled Song'}
                    {info.artist ? ` — ${info.artist}` : ''}
                  </span>
                </div>
              )}

              {info.expectedFileName && (
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-zinc-500 shrink-0">
                    {isInstrumentalTarget ? 'Saved instrumental:' : 'Saved file:'}
                  </span>
                  <span
                    className={`font-mono truncate ${
                      isInstrumentalTarget ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                    title={info.expectedFileName}
                  >
                    {info.expectedFileName}
                  </span>
                </div>
              )}

              {info.expectedLocation && (
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-zinc-500 shrink-0">Location:</span>
                  <span className="font-mono text-zinc-300 break-all" title={info.expectedLocation}>
                    {info.expectedLocation}
                  </span>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-800/70 text-xs text-red-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Option 1: Upload / Pick Song File */}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.webm,.mp4"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!isWorking) setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOver(false);
            }}
            onDrop={handleDropFile}
          >
            <button
              type="button"
              disabled={isWorking}
              onClick={() => fileInputRef.current?.click()}
              className={`w-full p-4 rounded-xl border text-left flex items-center gap-3.5 transition group cursor-pointer active:scale-[0.99] disabled:opacity-60 ${
                isDragOver
                  ? 'bg-rose-950/35 border-rose-500'
                  : 'bg-zinc-950/80 hover:bg-zinc-900 border-zinc-800 hover:border-rose-500/50'
              }`}
            >
              <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 group-hover:scale-105 transition shrink-0">
                {isSubmittingFile ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-white group-hover:text-rose-300 transition flex items-center gap-2">
                  <span>
                    {isSubmittingFile
                      ? isInstrumentalTarget
                        ? 'Loading instrumental file...'
                        : 'Loading song file...'
                      : isInstrumentalTarget
                        ? 'Select or Drop Instrumental File'
                        : 'Select or Drop Song File'}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-0.5 truncate">
                  {info.expectedFileName
                    ? isInstrumentalTarget
                      ? `Locate "${info.expectedFileName}" or pick another instrumental audio file (.mp3, .flac, .wav, .m4a)`
                      : `Locate "${info.expectedFileName}" or pick another audio file (.mp3, .flac, .wav, .m4a)`
                    : isInstrumentalTarget
                      ? 'Choose an instrumental/off-vocal audio file (.mp3, .flac, .wav, .m4a, .ogg)'
                      : 'Choose an audio file from your computer (.mp3, .flac, .wav, .m4a, .ogg)'}
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-rose-400 group-hover:translate-x-0.5 transition shrink-0" />
            </button>
          </div>

          {/* Divider */}
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-zinc-800" />
            <span className="text-xs font-mono text-zinc-500">or</span>
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          {/* Option 2: Paste Song / Video URL */}
          <form
            onSubmit={handleSubmitUrl}
            className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-3"
          >
            <div>
              <span className="text-xs font-bold text-white block">
                {isInstrumentalTarget ? 'Enter Instrumental URL' : 'Enter Song or Video URL'}
              </span>
              <span className="text-xs text-zinc-400 block mt-0.5">
                Supports YouTube, YouTube Music, Spotify tracks, or direct audio URLs
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 bg-zinc-900 border border-zinc-800 focus-within:border-pink-500/60 rounded-xl px-3 py-2.5 transition min-w-0">
                <Link2 className="w-4 h-4 text-pink-400 shrink-0" />
                <input
                  type="text"
                  value={urlInput}
                  disabled={isWorking}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="https://www.youtube.com/watch?v=... or audio URL"
                  className="flex-1 bg-transparent text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none min-w-0"
                />
                {(detectedSpotifyId || detectedSpotifyShort) && (
                  <span className="text-[11px] font-mono text-emerald-400 shrink-0 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    Spotify
                  </span>
                )}
                {detectedYouTubeId && (
                  <span className="text-[11px] font-mono text-emerald-400 shrink-0 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    {detectedYouTubeId}
                  </span>
                )}
                {detectedDirectUrl && (
                  <span className="text-[11px] font-mono text-sky-400 shrink-0 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    Audio URL
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  isWorking ||
                  (!detectedSpotifyId &&
                    !detectedSpotifyShort &&
                    !detectedYouTubeId &&
                    !detectedDirectUrl)
                }
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition shadow-sm active:scale-95 cursor-pointer shrink-0 inline-flex items-center gap-1.5"
              >
                {isSubmittingUrl && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSubmittingUrl ? 'Loading...' : 'Load URL'}</span>
              </button>
            </div>

            {/* Live link preview */}
            {(detectedSpotifyId || detectedSpotifyShort) && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/75 border border-emerald-500/25">
                {previewMeta?.thumbnailUrl ? (
                  <img
                    src={previewMeta.thumbnailUrl}
                    alt="Spotify cover art"
                    className="w-12 h-12 rounded-lg object-cover border border-zinc-800 bg-black shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                    {isResolvingPreview ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Music className="w-4 h-4" />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-zinc-100 truncate">
                    {isResolvingPreview
                      ? 'Loading Spotify track info...'
                      : previewMeta?.title || 'Spotify Track Ready'}
                  </p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {previewMeta?.author ? `${previewMeta.author} · ` : ''}
                    {previewMeta?.duration
                      ? formatSeconds(previewMeta.duration)
                      : detectedSpotifyId || 'Resolving track'}
                  </p>
                </div>
              </div>
            )}

            {detectedYouTubeId && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/75 border border-zinc-800">
                <img
                  src={`https://i.ytimg.com/vi/${detectedYouTubeId}/mqdefault.jpg`}
                  alt="YouTube video thumbnail"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackTried) {
                      img.dataset.fallbackTried = '1';
                      img.src = `https://i.ytimg.com/vi/${detectedYouTubeId}/hqdefault.jpg`;
                    }
                  }}
                  className="w-24 aspect-video rounded-lg object-cover border border-zinc-800 bg-black shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-zinc-100 truncate">
                    {previewMeta?.title || 'YouTube Video Ready'}
                  </p>
                  {previewMeta?.author && (
                    <p className="text-[11px] text-zinc-400 truncate">
                      {previewMeta.author}
                    </p>
                  )}
                  <p className="text-[11px] font-mono text-zinc-500 truncate">
                    youtube.com/watch?v={detectedYouTubeId}
                  </p>
                </div>
              </div>
            )}

            {detectedDirectUrl && previewMeta?.provider === 'direct-audio' && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/75 border border-zinc-800">
                <div className="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-zinc-100 truncate">
                    {previewMeta.title}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {previewMeta.author} · Direct Audio URL
                  </p>
                </div>
              </div>
            )}
          </form>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60">
          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-zinc-300 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
          >
            {isInstrumentalTarget ? 'Continue Without Instrumental' : 'Continue Without Audio'}
          </button>
        </div>
      </div>
    </div>
  );
};
