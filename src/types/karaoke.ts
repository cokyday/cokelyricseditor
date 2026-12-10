export interface KaraokeWord {
  id: string;
  text: string;
  ruby: string;
  furigana?: string;
  romanization: string;
  japaneseText: string;
  translation: string;
  startTime: number;
  endTime: number;
  color: string;
}

export interface KaraokeLine {
  id: string;
  text: string;
  romanization: string;
  japaneseText: string;
  furigana?: string;
  translation: string;
  startTime: number;
  endTime: number;
  leadInDuration: number;
  words: KaraokeWord[];
}

export interface BackgroundSettings {
  type: string;
  brightness: number;
  contrast: number;
  blur: number;
  overlayOpacity: number;
  ambientEffect: string;
}

export interface InstrumentalSceneMarker {
  id: string;
  label: string;
  mainStartTime: number;
  mainEndTime: number;
}

export interface SongMetadata {
  id: string;
  title: string;
  artist: string;
  audioUrl: string;
  audioFileName: string;
  audioFilePath?: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  instrumentalYoutubeVideoId?: string;
  instrumentalYoutubeUrl?: string;
  instrumentalAudioFileName?: string;
  instrumentalAudioFilePath?: string;
  instrumentalOffsetSec?: number;
  instrumentalTrimStartSec?: number;
  instrumentalTrimEndSec?: number;
  instrumentalSceneMarkers?: InstrumentalSceneMarker[];
  mainVolume?: number;
  instrumentalVolume?: number;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  spotifyCoverUrl?: string;
  duration: number;
  theme: string;
  wipeColor: string;
  ambientEffect: string;
  hitSoundMode: string;
  hitSoundVolume: number;
  cursorStyle: string;
  lyricFormat: string;
  backgroundSettings: BackgroundSettings;
  lines: KaraokeLine[];
  translationLanguage: string;
  textEffect: string;
}

export interface KaraokeProject {
  version: string;
  app: string;
  type: string;
  exportedAt: string;
  playbackRate: number;
  activeLineIndex: number;
  activeWordIndex: number;
  song: SongMetadata;
}

export const TRANSLATION_LANGUAGES = [
  'English (US)',
  'Indonesia (Bahasa Indonesia)',
  'Spanish (Español)',
  'France (Le Français)',
  'German (Deutsch)',
  'Korean (한글)',
  'Chinese (简体中文)',
  'Portuguese (Português)',
  'Vietnamese (Tiếng Việt)',
  'Thailand (ภาษาไทย)',
] as const;

