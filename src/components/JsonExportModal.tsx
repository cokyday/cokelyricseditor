import React, { useState } from 'react';
import { KaraokeLine, KaraokeProject } from '../types/karaoke';
import { Save, Copy, Check, X, FileJson, FileText, Download, Eye } from 'lucide-react';

interface JsonExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: KaraokeProject;
}

type ExportFormatTab = 'json' | 'srt' | 'lrc' | 'txt';

function cleanStandardLyricLine(line: KaraokeLine, isRomaji: boolean): string {
  const raw = (line.text || (isRomaji ? line.romanization : line.japaneseText) || '').trim();
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatLrcTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
}

function buildStandardSrt(lines: KaraokeLine[], isRomaji: boolean): string {
  const valid = lines
    .map((line) => ({
      text: cleanStandardLyricLine(line, isRomaji),
      start: Math.max(0, typeof line.startTime === 'number' && Number.isFinite(line.startTime) ? line.startTime : 0),
      end: Math.max(0, typeof line.endTime === 'number' && Number.isFinite(line.endTime) ? line.endTime : 0),
    }))
    .filter((item) => item.text.length > 0)
    .sort((a, b) => a.start - b.start);

  return valid
    .map((item, idx) => {
      let end = Math.max(item.start + 0.1, item.end || item.start + 2.5);
      const next = valid[idx + 1];
      if (next && next.start > item.start + 0.1 && end > next.start) {
        end = Math.max(item.start + 0.1, Number((next.start - 0.01).toFixed(3)));
      }
      return `${idx + 1}\n${formatSrtTimestamp(item.start)} --> ${formatSrtTimestamp(end)}\n${item.text}`;
    })
    .join('\n\n');
}

function buildStandardLrc(
  lines: KaraokeLine[],
  isRomaji: boolean,
  title: string,
  artist: string,
  durationSec: number
): string {
  const headers: string[] = [];
  const cleanTitle = (title || '').replace(/[\[\]\r\n]+/g, ' ').trim();
  const cleanArtist = (artist || '').replace(/[\[\]\r\n]+/g, ' ').trim();
  if (cleanTitle) headers.push(`[ti:${cleanTitle}]`);
  if (cleanArtist && !/^(?:Unknown Artist|Audio Track|Spotify Artist|YouTube Artist)$/i.test(cleanArtist)) {
    headers.push(`[ar:${cleanArtist}]`);
  }
  if (durationSec > 0) {
    const mins = Math.floor(durationSec / 60);
    const secs = Math.floor(durationSec % 60);
    headers.push(`[length:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}]`);
  }

  const body = lines
    .map((line) => ({
      text: cleanStandardLyricLine(line, isRomaji),
      start: Math.max(0, typeof line.startTime === 'number' && Number.isFinite(line.startTime) ? line.startTime : 0),
    }))
    .filter((item) => item.text.length > 0)
    .sort((a, b) => a.start - b.start)
    .map((item) => `${formatLrcTimestamp(item.start)} ${item.text}`);

  if (headers.length > 0 && body.length > 0) {
    return `${headers.join('\n')}\n\n${body.join('\n')}`;
  }
  return [...headers, ...body].join('\n');
}

function buildStandardTxt(lines: KaraokeLine[], isRomaji: boolean): string {
  return lines
    .map((line) => cleanStandardLyricLine(line, isRomaji))
    .filter((text) => text.length > 0)
    .join('\n');
}

export const JsonExportModal: React.FC<JsonExportModalProps> = ({
  isOpen,
  onClose,
  project,
}) => {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<ExportFormatTab>('json');

  if (!isOpen) return null;

  // Clone and ensure complete unified format (compatible with both Transcriber Editor and Karaoke Tester)
  const isRomaji = project.song?.lyricFormat !== 'nihongo' && project.song?.lyricFormat !== 'japanese';
  const linesWithReadings = (project.song?.lines || []).map((l, lIdx) => {
    const lineText = (l.text || (isRomaji ? l.romanization : l.japaneseText) || '').trim();
    const lineRomaji = (l.romanization || (isRomaji ? lineText : '')).trim();
    const lineJapanese = (l.japaneseText || (!isRomaji ? lineText : '')).trim();
    const lineFurigana = (l.furigana || '').trim();

    return {
      ...l,
      id: l.id || `line-${lIdx}-${Date.now()}`,
      text: lineText,
      romanization: lineRomaji,
      japaneseText: lineJapanese,
      furigana: lineFurigana,
      ruby: lineFurigana,
      translation: l.translation || '',
      startTime: Number((typeof l.startTime === 'number' ? l.startTime : 0).toFixed(2)),
      endTime: Number((typeof l.endTime === 'number' ? l.endTime : 0).toFixed(2)),
      leadInDuration: typeof l.leadInDuration === 'number' ? Number(l.leadInDuration.toFixed(2)) : 1.8,
      words: (l.words || []).map((w, wIdx) => {
        const wordText = (w.text || (isRomaji ? w.romanization : w.japaneseText) || '').trim();
        const wordRomaji = (w.romanization || (isRomaji ? wordText : '')).trim();
        const wordJapanese = (w.japaneseText || (!isRomaji ? wordText : '')).trim();
        const rawFurigana = (w.furigana || w.ruby || '').trim();
        const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wordJapanese || wordText);
        const wordFurigana = hasKanji ? rawFurigana : (rawFurigana && rawFurigana !== wordJapanese && rawFurigana !== wordRomaji ? rawFurigana : '');

        return {
          ...w,
          id: w.id || `word-${lIdx}-${wIdx}-${Date.now()}`,
          text: wordText,
          furigana: wordFurigana,
          ruby: wordFurigana,
          romanization: wordRomaji,
          japaneseText: wordJapanese,
          translation: '',
          startTime: Number((typeof w.startTime === 'number' ? w.startTime : 0).toFixed(2)),
          endTime: Number((typeof w.endTime === 'number' ? w.endTime : 0).toFixed(2)),
          color: w.color || 'default',
        };
      }),
    };
  });

  const duration = project.song?.duration || 180;
  const cleanProject = {
    ...project,
    version: '1.0',
    app: 'cokyday-karaoke-studio',
    type: 'cokesync-project',
    savedAt: new Date().toISOString(),
    exportedAt: new Date().toISOString(),
    songTitle: project.song?.title || '',
    artist: project.song?.artist || '',
    lyricFormat: project.song?.lyricFormat || (isRomaji ? 'romaji' : 'japanese'),
    audioFileName: project.song?.audioFileName || '',
    audioFilePath: project.song?.audioFilePath || '',
    instrumentalAudioFileName: project.song?.instrumentalAudioFileName || '',
    instrumentalAudioFilePath: project.song?.instrumentalAudioFilePath || '',
    audioDuration: duration,
    rawLyricsText: linesWithReadings.map((l) => l.text).join('\n'),
    markerA: 0,
    markerB: Math.min(5, duration),
    mainVolume: 100,
    instrumentalVolume: 100,
    lyricLines: linesWithReadings.map((l) => ({
      id: l.id,
      text: l.text,
      romanization: l.romanization,
      japaneseText: l.japaneseText,
      ruby: l.furigana,
      furigana: l.furigana,
      translation: l.translation,
      startTime: l.startTime,
      endTime: l.endTime,
      words: l.words,
    })),
    song: {
      ...project.song,
      audioFilePath: project.song?.audioFilePath || '',
      instrumentalAudioFilePath: project.song?.instrumentalAudioFilePath || '',
      mainVolume: 100,
      instrumentalVolume: 100,
      theme: project.song?.theme || 'black',
      lyricFormat: project.song?.lyricFormat || (isRomaji ? 'romaji' : 'japanese'),
      translationLanguage: project.song?.translationLanguage || '',
      lines: linesWithReadings,
    },
  };

  const jsonString = JSON.stringify(cleanProject, null, 2);
  const srtString = buildStandardSrt(project.song?.lines || [], isRomaji);
  const lrcString = buildStandardLrc(
    project.song?.lines || [],
    isRomaji,
    project.song?.title || '',
    project.song?.artist || '',
    duration
  );
  const txtString = buildStandardTxt(project.song?.lines || [], isRomaji);

  const safeTitle = (project.song?.title || 'project').replace(/[/\\?%*:|"<>]/g, '_').trim() || 'project';
  const safeArtist = (project.song?.artist || '').replace(/[/\\?%*:|"<>]/g, '_').trim();
  const baseFilename = safeArtist ? `${safeArtist}_-_${safeTitle}` : safeTitle;

  const formatContentMap: Record<ExportFormatTab, { content: string; filename: string; mime: string; label: string }> = {
    json: {
      content: jsonString,
      filename: `${baseFilename}.cokesync.json`,
      mime: 'application/json',
      label: 'JSON',
    },
    srt: {
      content: srtString,
      filename: `${baseFilename}.srt`,
      mime: 'text/plain;charset=utf-8',
      label: '.SRT',
    },
    lrc: {
      content: lrcString,
      filename: `${baseFilename}.lrc`,
      mime: 'text/plain;charset=utf-8',
      label: '.LRC',
    },
    txt: {
      content: txtString,
      filename: `${baseFilename}.txt`,
      mime: 'text/plain;charset=utf-8',
      label: '.TXT',
    },
  };

  const activeData = formatContentMap[activeTab];

  const triggerDownload = (fmt: ExportFormatTab) => {
    const target = formatContentMap[fmt];
    const blob = new Blob([target.content], { type: target.mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = target.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(activeData.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-6">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/80">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-pink-500/10 text-pink-400 border border-pink-500/20 rounded-xl">
              <FileJson className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-white text-sm">Save Project</h3>
              <p className="text-xs text-zinc-400">
                Preview Project, Save Project &amp; Import Project
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5">
          {/* Primary Action & Standard Subtitle/Lyric Export Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/55">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('srt');
                  triggerDownload('srt');
                }}
                disabled={project.song.lines.length === 0}
                title="Download clean SubRip subtitle file (.srt)"
                className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                <span>Export .srt</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('lrc');
                  triggerDownload('lrc');
                }}
                disabled={project.song.lines.length === 0}
                title="Download clean standard synced lyrics file (.lrc)"
                className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span>Export .lrc</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('txt');
                  triggerDownload('txt');
                }}
                disabled={project.song.lines.length === 0}
                title="Download clean plain lyrics text file (.txt)"
                className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <FileText className="w-3.5 h-3.5 text-amber-400" />
                <span>Export .txt</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab('json');
                triggerDownload('json');
              }}
              className="px-3.5 py-1.5 bg-gradient-to-r from-pink-500 to-rose-600 hover:from-pink-600 hover:to-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-pink-500/20 transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save Project (.json)
            </button>
          </div>

          {/* Preview Section with Clear Title + Format Tabs + Code Viewer */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden shadow-inner">
            <div className="px-3.5 py-2.5 border-b border-zinc-800 bg-zinc-900/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-100 shrink-0">
                  Preview Format
                </span>
                <span className="text-[11px] text-zinc-400 font-mono truncate">
                  • <strong className="text-zinc-200">{activeData.filename}</strong> ({project.song.lines.length} lines)
                </span>
              </div>

              <button
                type="button"
                onClick={handleCopy}
                className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : `Copy ${activeData.label}`}
              </button>
            </div>

            <div className="px-3.5 py-2 border-b border-zinc-800/80 bg-zinc-950/90 flex flex-wrap items-center gap-1.5">
              {(['json', 'srt', 'lrc', 'txt'] as ExportFormatTab[]).map((tab) => {
                const label = tab === 'json' ? 'Project (.json)' : `.${tab}`;
                return (
                  <button
                    key={tab}
                    type="button"
                    title={`Preview ${label} output`}
                    onClick={() => {
                      setActiveTab(tab);
                      setCopied(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      activeTab === tab
                        ? 'bg-pink-500/20 text-pink-300 border border-pink-500/40 shadow-sm'
                        : 'bg-zinc-900/80 text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-800'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Code viewer */}
            <div className="p-3.5 max-h-[260px] overflow-y-auto font-mono text-[11px] text-zinc-300">
              <pre className="whitespace-pre-wrap break-words">{activeData.content || '(No lyric lines to export)'}</pre>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

