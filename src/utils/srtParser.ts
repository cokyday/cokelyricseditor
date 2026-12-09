import { KaraokeLine, KaraokeProject, KaraokeWord } from '../types/karaoke';
import {
  segmentJapaneseText,
  offlineTranslateWord,
  ensureCompleteLyricReadings,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
  distributeMoraWordTimings,
} from './offlineJapaneseTranslator';

export interface ParsedSrtCue {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
}

/**
 * Parses an SRT timestamp format (HH:MM:SS,mmm or HH:MM:SS.mmm) into seconds with 2 decimal precision.
 */
export function parseSrtTimestamp(timeStr: string): number {
  if (!timeStr || typeof timeStr !== 'string') return 0;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return 0;

  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const millis = parseInt(match[4].padEnd(3, '0').slice(0, 3), 10);

  return Number((hours * 3600 + minutes * 60 + seconds + millis / 1000).toFixed(2));
}

/**
 * Checks if a string content matches SubRip (.srt) subtitle structure.
 */
export function isSrtContent(content: string): boolean {
  if (!content || typeof content !== 'string') return false;
  return /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/.test(content);
}

/**
 * Parses raw .srt file content into structured subtitle cues.
 */
export function parseSrt(srtContent: string): ParsedSrtCue[] {
  if (!srtContent || typeof srtContent !== 'string') return [];

  // Normalize line breaks
  const normalized = srtContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const cues: ParsedSrtCue[] = [];

  for (const block of blocks) {
    const rawLines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 0) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }

    if (timeLineIdx === -1) continue;

    const timeLine = rawLines[timeLineIdx];
    const match = timeLine.match(/(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/);
    if (!match) continue;

    const startSec = parseSrtTimestamp(match[1]);
    const endSec = parseSrtTimestamp(match[2]);

    // Subtitle text lines follow the timestamp line
    const textLines = rawLines.slice(timeLineIdx + 1);
    const cleanText = textLines
      .join(' ')
      .replace(/<[^>]*>/g, '') // Strip HTML tags
      .replace(/\{[^\}]*\}/g, '') // Strip subtitle style tags
      .trim();

    if (!cleanText) continue;

    cues.push({
      index: cues.length + 1,
      startTime: startSec,
      endTime: Math.max(Number((startSec + 0.1).toFixed(2)), endSec),
      text: cleanText,
    });
  }

  // Sort chronologically
  cues.sort((a, b) => a.startTime - b.startTime);

  return cues;
}

const DEFAULT_WORD_COLOR = '#FF2A85';

/**
 * Converts parsed SRT cues into KaraokeLines with detailed, non-overlapping word-level timing.
 */
export function srtCuesToKaraokeLines(
  cues: ParsedSrtCue[],
  isRomajiDefault: boolean = true
): KaraokeLine[] {
  const now = Date.now();

  const lines: KaraokeLine[] = cues.map((cue, lineIdx) => {
    const lineId = `srt-line-${lineIdx}-${now + lineIdx}`;
    const lineStart = cue.startTime;
    const lineEnd = Math.max(Number((lineStart + 0.2).toFixed(2)), cue.endTime);
    const lineSpan = Math.max(0.1, Number((lineEnd - lineStart).toFixed(2)));

    const hasJapaneseChars = /[\u3040-\u30ff\u4e00-\u9faf]/.test(cue.text);
    const isRomaji = !hasJapaneseChars && isRomajiDefault;

    // Segment into words: space-separated for Romaji/English, or semantic morae for Japanese
    const tokens = isRomaji
      ? cue.text.split(/\s+/).filter(Boolean)
      : segmentJapaneseText(cue.text);

    const safeTokens = tokens.length > 0 ? tokens : [cue.text];
    const tokenIsEn = classifyLineTokensEnglishVsRomaji(safeTokens);
    const distributed = distributeMoraWordTimings(safeTokens, lineStart, lineEnd);

    const words: KaraokeWord[] = safeTokens.map((tok, wIdx) => {
      const dw = distributed[wIdx];
      const wStart = dw ? dw.startTime : lineStart;
      const safeEnd = dw ? dw.endTime : Math.max(Number((wStart + 0.05).toFixed(2)), lineEnd);

      const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
      const isEnTok = !isTokJp && Boolean(tokenIsEn[wIdx]);
      const trans = offlineTranslateWord(tok, isRomaji, isEnTok);

      return {
        id: `word-${lineIdx}-${wIdx}-${now + lineIdx}`,
        text: tok,
        startTime: wStart,
        endTime: safeEnd,
        romanization: isEnTok ? tok : (trans.romanization || (isRomaji ? tok : '')),
        japaneseText: isEnTok ? tok : (trans.japaneseText || (isRomaji ? tok : tok)),
        ruby: isEnTok ? '' : (trans.furigana || ''),
        furigana: isEnTok ? '' : (trans.furigana || ''),
        translation: '',
        color: DEFAULT_WORD_COLOR,
      };
    });

    const leadInDuration = lineIdx === 0
      ? (lineStart >= 2.0 ? 1.8 : 0.5)
      : (lineStart - cues[lineIdx - 1].endTime >= 2.0 ? 1.8 : 0.4);

    const lineJapanese = isRomaji
      ? joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text))
      : cue.text;
    const lineRomaji = words.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();

    return {
      id: lineId,
      text: cue.text,
      romanization: lineRomaji || cue.text,
      japaneseText: lineJapanese || cue.text,
      furigana: '',
      translation: '',
      startTime: lineStart,
      endTime: lineEnd,
      leadInDuration,
      words,
    };
  });

  return ensureCompleteLyricReadings(lines);
}

/**
 * Builds a complete KaraokeProject directly from an SRT file content.
 */
export function srtToProject(srtContent: string, fileName?: string): KaraokeProject {
  const cues = parseSrt(srtContent);
  const now = Date.now();
  const title = fileName ? fileName.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ') : 'SRT Project';
  const lines = srtCuesToKaraokeLines(cues);

  const maxEndTime = cues.length > 0 ? cues[cues.length - 1].endTime : 180;
  const songDuration = Math.max(180, Math.ceil(maxEndTime + 5));

  return {
    version: '1.0',
    app: 'cokyday-karaoke-studio',
    type: 'word-sync-project',
    exportedAt: new Date().toISOString(),
    playbackRate: 1,
    activeLineIndex: 0,
    activeWordIndex: 0,
    song: {
      id: `srt-${now}`,
      title,
      artist: 'SRT Subtitles',
      audioUrl: '',
      audioFileName: fileName || 'audio.mp3',
      duration: songDuration,
      theme: 'black',
      wipeColor: 'pink',
      ambientEffect: 'none',
      hitSoundMode: 'soft',
      hitSoundVolume: 50,
      cursorStyle: 'music',
      lyricFormat: 'romaji',
      backgroundSettings: {
        type: 'black',
        brightness: 100,
        contrast: 100,
        blur: 0,
        overlayOpacity: 50,
        ambientEffect: 'none',
      },
      lines,
      translationLanguage: '',
      textEffect: 'static',
    },
  };
}
