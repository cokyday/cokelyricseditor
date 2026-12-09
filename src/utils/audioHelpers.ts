import { KaraokeLine } from '../types/karaoke';
import { distributeMoraWordTimings, estimateVocalMoraCount } from './offlineJapaneseTranslator';

export function formatSeconds(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '00:00.00';
  const totalCentis = Math.round(seconds * 100);
  const mins = Math.floor(totalCentis / 6000);
  const secs = Math.floor((totalCentis % 6000) / 100);
  const centis = totalCentis % 100;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${centis.toString().padStart(2, '0')}`;
}

export function parseFormattedSeconds(timeStr: string): number | null {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  const match = trimmed.match(/^(\d+):([0-5]?\d)(?:\.(\d+))?$/);
  if (match) {
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    const centisRaw = (match[3] || '0').slice(0, 2).padEnd(2, '0');
    const centis = parseInt(centisRaw, 10) / 100;
    return Number((mins * 60 + secs + centis).toFixed(2));
  }
  const num = parseFloat(trimmed);
  if (!isNaN(num) && num >= 0) {
    return Number(num.toFixed(2));
  }
  return null;
}

/**
 * Guarantees monotonic, strictly ordered word and line timings without identical or overlapping timestamps:
 * 1. Every word has startTime < endTime (at least 0.05s)
 * 2. Words are strictly ordered without identical timestamps
 * 3. Line boundaries are automatically recalculated from word range
 * 4. Consecutive lines are checked so timers do not collide
 * 5. If maxDuration is provided, scales and clamps all timestamps so they NEVER exceed maxDuration
 */
export function recalculateAndCalibrateTimings(lines: KaraokeLine[], maxDuration?: number): KaraokeLine[] {
  if (!lines || lines.length === 0) return [];

  const maxAllowed = typeof maxDuration === 'number' && !isNaN(maxDuration) && maxDuration > 0
    ? Math.max(0.5, maxDuration - 0.1)
    : 0;

  let workingLines = [...lines];

  // Guard: never shrink every timestamp across the song for minor outro/rounding differences (e.g. Spotify rounded duration)
  // Only apply proportional scaling if the song timeline itself is massively scaled beyond maxAllowed (and first cue isn't anchored at realistic early offset)
  if (maxAllowed > 0) {
    const currentMax = workingLines.reduce((max, l) => {
      const lineEnd = typeof l.endTime === 'number' ? l.endTime : 0;
      const wordsMax = Array.isArray(l.words) ? l.words.reduce((wMax, w) => Math.max(wMax, w.endTime || 0), 0) : 0;
      return Math.max(max, lineEnd, wordsMax);
    }, 0);

    const firstStart = typeof workingLines[0]?.startTime === 'number' ? workingLines[0].startTime : 0;
    const isMinorOverrun = currentMax - maxAllowed <= 15 || (firstStart < maxAllowed * 0.75 && currentMax <= maxAllowed * 1.15);

    if (currentMax > maxAllowed && !isMinorOverrun && !(maxAllowed <= 35 && currentMax > 60)) {
      const scale = maxAllowed / currentMax;
      workingLines = workingLines.map((l) => ({
        ...l,
        startTime: Number((l.startTime * scale).toFixed(3)),
        endTime: Number((l.endTime * scale).toFixed(3)),
        words: (l.words || []).map((w) => ({
          ...w,
          startTime: Number((w.startTime * scale).toFixed(3)),
          endTime: Number((w.endTime * scale).toFixed(3)),
        })),
      }));
    }
  }

  const calibrated: KaraokeLine[] = [];
  let globalCursor = 0;

  for (let lineIdx = 0; lineIdx < workingLines.length; lineIdx++) {
    const line = workingLines[lineIdx];
    let lineStart = typeof line.startTime === 'number' && !isNaN(line.startTime) ? Math.max(0, line.startTime) : lineIdx * 4;
    let lineEnd = typeof line.endTime === 'number' && !isNaN(line.endTime) ? Math.max(lineStart + 0.08, line.endTime) : lineStart + 4;

    if (maxAllowed > 0 && lineStart >= maxAllowed - 0.15) {
      lineStart = Math.max(0, maxAllowed - 0.2);
    }

    // Enforce strictly non-overlapping line timestamps WITHOUT drifting touching or real cue start times
    if (lineIdx > 0 && lineStart < globalCursor - 0.001) {
      const prevLine = calibrated[lineIdx - 1];
      if (prevLine && lineStart >= prevLine.startTime + 0.06) {
        const trimmedPrevEnd = Number(Math.max(prevLine.startTime + 0.04, lineStart - 0.015).toFixed(3));
        prevLine.endTime = trimmedPrevEnd;
        if (Array.isArray(prevLine.words) && prevLine.words.length > 0) {
          prevLine.words = prevLine.words.map((pw) => {
            const clampedEnd = Math.min(pw.endTime, trimmedPrevEnd);
            const clampedStart = Math.min(pw.startTime, Math.max(prevLine.startTime, clampedEnd - 0.02));
            return { ...pw, startTime: clampedStart, endTime: Math.max(clampedStart + 0.02, clampedEnd) };
          });
        }
        globalCursor = trimmedPrevEnd;
      } else {
        if (maxAllowed > 0 && globalCursor >= maxAllowed - 0.15) {
          lineStart = Math.min(maxAllowed - 0.08, Number((globalCursor + 0.02).toFixed(3)));
        } else {
          lineStart = Number((globalCursor + 0.02).toFixed(3));
        }
        lineEnd = Math.max(lineEnd, Number((lineStart + 0.25).toFixed(3)));
      }
    } else if (lineIdx === 0 && lineStart < 0) {
      lineStart = 0;
      lineEnd = Math.max(lineEnd, 0.5);
    }

    if (maxAllowed > 0 && lineEnd > maxAllowed) {
      lineEnd = maxAllowed;
      if (lineStart >= lineEnd) {
        lineStart = Math.max(0, lineEnd - 0.15);
      }
    }

    let words = Array.isArray(line.words) ? [...line.words] : [];
    if (words.length > 0) {
      // Sort words chronologically
      words.sort((a, b) => a.startTime - b.startTime);

      // Clamp words strictly inside [lineStart, lineEnd] without letting a bad outlier word expand lineEnd across solos/next lines
      const span = Math.max(0.12, lineEnd - lineStart);
      const allOutOfBounds = words.every((w) => w.endTime <= lineStart + 0.02 || w.startTime >= lineEnd - 0.02);

      if (allOutOfBounds) {
        const distributed = distributeMoraWordTimings(
          words.map((w) => w.text),
          lineStart,
          lineEnd,
          words.map((w) => w.furigana || w.romanization)
        );
        words = words.map((w, idx) => ({
          ...w,
          startTime: distributed[idx]?.startTime ?? lineStart,
          endTime: distributed[idx]?.endTime ?? lineEnd,
        }));
      } else {
        let wordCursor = lineStart;
        words = words.map((w, wIdx) => {
          const remainingWords = words.length - 1 - wIdx;
          const maxWordEnd = Math.max(lineStart + 0.04, lineEnd - remainingWords * 0.03);
          let wStart = typeof w.startTime === 'number' && !isNaN(w.startTime) ? w.startTime : wordCursor;
          wStart = Math.max(wordCursor, Math.min(wStart, Math.max(lineStart, maxWordEnd - 0.03)));

          const rawDur = typeof w.endTime === 'number' && !isNaN(w.endTime) && w.endTime > w.startTime
            ? Math.max(0.03, w.endTime - w.startTime)
            : span / words.length;

          let wEnd = wIdx === words.length - 1
            ? Math.max(wStart + 0.03, Math.min(lineEnd, rawDur > 0.04 ? wStart + rawDur : Math.max(wStart + rawDur, lineEnd - 0.12)))
            : Math.min(maxWordEnd, Math.max(wStart + 0.03, wStart + rawDur));

          if (maxAllowed > 0 && wEnd > maxAllowed) {
            wEnd = maxAllowed;
            if (wStart >= wEnd) wStart = Math.max(lineStart, wEnd - 0.03);
          }

          wordCursor = Number(wEnd.toFixed(3));
          return {
            ...w,
            startTime: Number(wStart.toFixed(3)),
            endTime: Number(wEnd.toFixed(3)),
          };
        });
      }
    } else {
      if (lineEnd <= lineStart) {
        lineEnd = Number((lineStart + 1.5).toFixed(3));
      }
      if (maxAllowed > 0 && lineEnd > maxAllowed) {
        lineEnd = maxAllowed;
      }
    }

    const gap = lineStart - globalCursor;
    let calibratedLeadIn = 1.8;
    if (gap >= 2.0) calibratedLeadIn = 1.8;
    else if (gap > 0.6) calibratedLeadIn = Number((gap * 0.75).toFixed(2));
    else calibratedLeadIn = 0.4;

    globalCursor = Number(lineEnd.toFixed(3));

    calibrated.push({
      ...line,
      startTime: Number(lineStart.toFixed(3)),
      endTime: Number(lineEnd.toFixed(3)),
      leadInDuration: calibratedLeadIn,
      words,
    });
  }

  return calibrated;
}

/**
 * Refines AI / acoustic lyric line boundaries using the actual decoded AudioBuffer RMS energy envelope.
 * Safely snaps line onsets forward past quiet intros/pauses and trims silent trailing tails
 * without altering already-accurate vocal cues or breaking monotonic song order.
 */
function computeVocalPresenceEnvelope(
  audioBuffer: AudioBuffer,
  hopSec: number = 0.025
): { rms: Float32Array; numFrames: number; globalNoiseFloor: number; maxRms: number } | null {
  const sampleRate = audioBuffer.sampleRate || 44100;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = (audioBuffer.numberOfChannels || 1) > 1 ? audioBuffer.getChannelData(1) : null;
  const hopSamples = Math.max(128, Math.floor(sampleRate * hopSec));
  const numFrames = Math.floor(ch0.length / hopSamples);
  if (numFrames < 20) return null;

  const rms = new Float32Array(numFrames);
  let prevSample = 0;
  let maxRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const startSample = f * hopSamples;
    let sumSqBroad = 0;
    let sumSqVocal = 0;
    for (let j = 0; j < hopSamples; j++) {
      const idx = startSample + j;
      const sample = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
      // First-order pre-emphasis accentuates sung consonants/formants (~500Hz-3.5kHz+) over bass drums
      const hp = sample - 0.85 * prevSample;
      prevSample = sample;
      sumSqBroad += sample * sample;
      sumSqVocal += hp * hp;
    }
    const broadRms = Math.sqrt(sumSqBroad / hopSamples);
    const vocalRms = Math.sqrt(sumSqVocal / hopSamples);
    const blended = vocalRms * 0.65 + broadRms * 0.35;
    rms[f] = blended;
    if (blended > maxRms) maxRms = blended;
  }

  const sortedAll = Float32Array.from(rms).sort();
  const globalNoiseFloor = sortedAll[Math.floor(sortedAll.length * 0.12)] || 0.002;
  return { rms, numFrames, globalNoiseFloor, maxRms };
}

export function refineTimingsWithAudioEnvelope(
  lines: KaraokeLine[],
  audioBuffer?: AudioBuffer | null
): KaraokeLine[] {
  if (!lines || lines.length === 0 || !audioBuffer || audioBuffer.length === 0) {
    return lines || [];
  }

  const sampleRate = audioBuffer.sampleRate || 44100;
  const duration = audioBuffer.duration || audioBuffer.length / sampleRate;
  if (!duration || duration < 1) return lines;

  const hopSec = 0.015; // 15ms high-resolution frames for tighter word attacks
  const env = computeVocalPresenceEnvelope(audioBuffer, hopSec);
  if (!env) return lines;
  const { rms, numFrames, globalNoiseFloor } = env;

  const clampFrame = (t: number) => Math.max(0, Math.min(numFrames - 1, Math.round(t / hopSec)));
  const avgEnergy = (fStart: number, fEnd: number): number => {
    const a = Math.max(0, fStart);
    const b = Math.min(numFrames - 1, fEnd);
    if (b < a) return 0;
    let sum = 0;
    for (let i = a; i <= b; i++) sum += rms[i];
    return sum / (b - a + 1);
  };

  const refined: KaraokeLine[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const oldStart = Math.max(0, Math.min(duration - 0.15, line.startTime));
    const oldEnd = Math.max(oldStart + 0.25, Math.min(duration, line.endTime));
    const prevEnd = i > 0 ? refined[i - 1].endTime : 0;
    const nextStart = i < lines.length - 1 ? lines[i + 1].startTime : duration;

    const fStart = clampFrame(oldStart);
    const fEnd = clampFrame(oldEnd);
    const lineFrames: number[] = [];
    for (let f = fStart; f <= fEnd; f++) lineFrames.push(rms[f]);
    lineFrames.sort((a, b) => a - b);

    const lineP65 = lineFrames[Math.floor(lineFrames.length * 0.65)] || globalNoiseFloor;
    const lineP25 = lineFrames[Math.floor(lineFrames.length * 0.25)] || globalNoiseFloor;
    const activeThresh = Math.max(globalNoiseFloor * 1.6, lineP25 + (lineP65 - lineP25) * 0.35);

    let newStart = oldStart;
    let newEnd = oldEnd;

    // 1. Safe onset refinement: snap only if the start window is clearly in quiet gap and vocal attack occurs within ±0.48s
    const startWinEnergy = avgEnergy(fStart, Math.min(fEnd, fStart + 6)); // first ~90ms
    if (startWinEnergy < activeThresh * 0.85 && lineP65 > globalNoiseFloor * 1.9) {
      const searchMinF = clampFrame(Math.max(prevEnd + 0.02, oldStart - 0.45));
      const searchMaxF = clampFrame(Math.min(oldEnd - 0.3, oldStart + 0.48));
      for (let f = searchMinF; f <= searchMaxF; f++) {
        if (rms[f] >= activeThresh && avgEnergy(f, Math.min(numFrames - 1, f + 4)) >= activeThresh) {
          const candidateStart = Number((f * hopSec).toFixed(3));
          if (Math.abs(candidateStart - oldStart) <= 0.48 && candidateStart < newEnd - 0.3) {
            newStart = candidateStart;
          }
          break;
        }
      }
    }

    // 2. Safe tail silence trim: pull back endTime if last >= 0.25s decayed near floor
    const minVocalDur = Math.max(0.7, Math.min(2.5, estimateVocalMoraCount(line.text) * 0.16));
    if (newEnd - newStart > minVocalDur + 0.3) {
      const tailFrames = Math.min(fEnd - fStart, 16); // up to 240ms
      const tailEnergy = avgEnergy(fEnd - Math.min(tailFrames, 6), fEnd);
      if (tailEnergy < activeThresh * 0.8 && lineP65 > globalNoiseFloor * 1.95) {
        const minEndFrame = clampFrame(newStart + minVocalDur);
        for (let f = fEnd; f >= minEndFrame; f--) {
          if (rms[f] >= activeThresh * 0.9) {
            const candidateEnd = Math.min(oldEnd, Number(((f + 6) * hopSec).toFixed(3)));
            if (candidateEnd >= newStart + minVocalDur && oldEnd - candidateEnd >= 0.18) {
              newEnd = candidateEnd;
            }
            break;
          }
        }
      }
    }

    newStart = Math.max(i > 0 ? prevEnd + 0.02 : 0, newStart);
    newEnd = Math.min(i < lines.length - 1 ? Math.max(newStart + 0.25, nextStart - 0.02) : duration, Math.max(newStart + 0.25, newEnd));

    let nextWords = line.words || [];
    if (nextWords.length > 0 && (Math.abs(newStart - oldStart) > 0.02 || Math.abs(newEnd - oldEnd) > 0.02)) {
      const oldSpan = Math.max(0.05, oldEnd - oldStart);
      const newSpan = Math.max(0.05, newEnd - newStart);
      nextWords = nextWords.map((w, wIdx) => {
        const r0 = Math.max(0, Math.min(1, (w.startTime - oldStart) / oldSpan));
        const r1 = Math.max(r0, Math.min(1, (w.endTime - oldStart) / oldSpan));
        const ws = wIdx === 0 ? newStart : newStart + r0 * newSpan;
        const we = wIdx === nextWords.length - 1 ? newEnd : Math.max(ws + 0.03, newStart + r1 * newSpan);
        return {
          ...w,
          startTime: Number(ws.toFixed(3)),
          endTime: Number(we.toFixed(3)),
        };
      });
    }

    // 3. Internal word-boundary onset & breath-valley snapping (±160ms around vocal attack peaks)
    if (nextWords.length >= 2 && newEnd - newStart >= 0.45 && lineP65 > globalNoiseFloor * 1.85) {
      const snappedWords = nextWords.map((w) => ({ ...w }));
      for (let wIdx = 1; wIdx < snappedWords.length; wIdx++) {
        const prevW = snappedWords[wIdx - 1];
        const curW = snappedWords[wIdx];
        const nominalBoundary = curW.startTime;
        const prevOldDur = Math.max(0.06, prevW.endTime - prevW.startTime);
        const curOldDur = Math.max(0.06, curW.endTime - curW.startTime);
        const minKeepPrev = Math.min(prevOldDur * 0.72, Math.max(0.11, prevOldDur * 0.45));
        const minKeepCur = Math.min(curOldDur * 0.72, Math.max(0.11, curOldDur * 0.45));
        const minAllowed = Math.max(prevW.startTime + minKeepPrev, nominalBoundary - 0.14);
        const maxAllowed = Math.min(curW.endTime - minKeepCur, nominalBoundary + 0.14);
        if (maxAllowed <= minAllowed + 0.02) continue;

        const wMinF = clampFrame(minAllowed);
        const wMaxF = clampFrame(maxAllowed);
        let bestF = -1;
        let bestContrast = activeThresh * 0.2;
        for (let f = wMinF; f <= wMaxF; f++) {
          const preE = avgEnergy(Math.max(0, f - 3), Math.max(0, f - 1));
          const postE = avgEnergy(f, Math.min(numFrames - 1, f + 3));
          const contrast = postE - preE;
          if (postE >= activeThresh * 0.65 && contrast > bestContrast) {
            bestContrast = contrast;
            bestF = f;
          }
        }
        if (bestF !== -1) {
          const snappedT = Number(Math.max(minAllowed, Math.min(maxAllowed, bestF * hopSec)).toFixed(3));
          // Check if there is a real quiet breath dip right before the attack frame
          let valleyDipF = -1;
          let minValleyE = Infinity;
          for (let vf = Math.max(clampFrame(prevW.startTime + 0.05), bestF - 5); vf < bestF; vf++) {
            if (rms[vf] < minValleyE) {
              minValleyE = rms[vf];
              valleyDipF = vf;
            }
          }
          const hasAudioValley = valleyDipF !== -1 && minValleyE < activeThresh * 0.62 && bestF - valleyDipF >= 2;
          const hadBreathGap = curW.startTime - prevW.endTime > 0.05;
          if (hasAudioValley) {
            prevW.endTime = Number(Math.max(prevW.startTime + 0.045, Math.min(snappedT - 0.025, valleyDipF * hopSec + 0.015)).toFixed(3));
          } else if (!hadBreathGap) {
            prevW.endTime = Math.max(prevW.startTime + 0.045, snappedT);
          } else {
            prevW.endTime = Math.min(prevW.endTime, Math.max(prevW.startTime + 0.045, snappedT - 0.02));
          }
          curW.startTime = snappedT;
        }
      }
      nextWords = snappedWords;
    }

    refined.push({
      ...line,
      startTime: Number(newStart.toFixed(3)),
      endTime: Number(newEnd.toFixed(3)),
      words: nextWords,
    });
  }

  return refined;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result);
    };
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(file);
  });
}

export async function getAudioDurationAndPeaks(
  file: File,
  peakCount: number = 200
): Promise<{ duration: number; peaks: number[]; audioBuffer: AudioBuffer }> {
  const arrayBuffer = await file.arrayBuffer();
  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  const duration = audioBuffer.duration;

  const rawData = audioBuffer.getChannelData(0);
  const blockSize = Math.floor(rawData.length / peakCount);
  const peaks: number[] = [];

  for (let i = 0; i < peakCount; i++) {
    const start = i * blockSize;
    let sum = 0;
    for (let j = 0; j < blockSize; j++) {
      sum += Math.abs(rawData[start + j] || 0);
    }
    peaks.push(Math.min(1, (sum / blockSize) * 3));
  }

  return { duration, peaks, audioBuffer };
}

// Generate realistic dummy peaks when using demo without audio file
export function generateSyntheticPeaks(count: number = 200): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = Math.sin(i * 0.1) * 0.3 + Math.sin(i * 0.05) * 0.4 + Math.random() * 0.3;
    peaks.push(Math.max(0.1, Math.min(1, Math.abs(v))));
  }
  return peaks;
}

/**
 * Converts an AudioBuffer into standard 16-bit PCM WAV Blob
 */
export function audioBufferToWavBlob(buffer: AudioBuffer, bitsPerSample: 16 | 8 = 16): Blob {
  const numOfChan = buffer.numberOfChannels;
  const bytesPerSample = bitsPerSample === 8 ? 1 : 2;
  const length = buffer.length * numOfChan * bytesPerSample + 44;
  const out = new DataView(new ArrayBuffer(length));
  const channels: Float32Array[] = [];
  const sampleRate = buffer.sampleRate;
  let offset = 0;
  let pos = 0;

  function setUint16(data: number) {
    out.setUint16(pos, data, true);
    pos += 2;
  }

  function setUint32(data: number) {
    out.setUint32(pos, data, true);
    pos += 4;
  }

  // RIFF header
  out.setUint8(pos++, 0x52); out.setUint8(pos++, 0x49); out.setUint8(pos++, 0x46); out.setUint8(pos++, 0x46); // "RIFF"
  setUint32(length - 8);
  out.setUint8(pos++, 0x57); out.setUint8(pos++, 0x41); out.setUint8(pos++, 0x56); out.setUint8(pos++, 0x45); // "WAVE"
  out.setUint8(pos++, 0x66); out.setUint8(pos++, 0x6d); out.setUint8(pos++, 0x74); out.setUint8(pos++, 0x20); // "fmt "
  setUint32(16); // subchunk1size (16 for PCM)
  setUint16(1); // PCM format
  setUint16(numOfChan);
  setUint32(sampleRate);
  setUint32(sampleRate * bytesPerSample * numOfChan); // byte rate
  setUint16(numOfChan * bytesPerSample); // block align
  setUint16(bitsPerSample); // bits per sample
  out.setUint8(pos++, 0x64); out.setUint8(pos++, 0x61); out.setUint8(pos++, 0x74); out.setUint8(pos++, 0x61); // "data"
  setUint32(length - pos - 4); // data chunk length

  for (let i = 0; i < buffer.numberOfChannels; i++) {
    channels.push(buffer.getChannelData(i));
  }

  while (offset < buffer.length) {
    for (let i = 0; i < numOfChan; i++) {
      const sample = Math.max(-1, Math.min(1, channels[i][offset]));
      if (bitsPerSample === 8) {
        out.setUint8(pos, Math.max(0, Math.min(255, Math.round((sample + 1) * 127.5))));
        pos += 1;
      } else {
        const pcm16 = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
        out.setInt16(pos, pcm16, true);
        pos += 2;
      }
    }
    offset++;
  }

  return new Blob([out.buffer], { type: 'audio/wav' });
}

/**
 * Optimizes an AudioBuffer for high-fidelity Japanese speech & vocal transcription:
 * Resamples mono WAV (adapting sample rate / bit depth on longer tracks so base64 JSON stays safely under 4.5MB Vercel serverless limits).
 */
export async function prepareOptimizedAudioPayload(
  file: File,
  audioBuffer: AudioBuffer,
  targetSampleRate: number = 24000
): Promise<{ base64: string; mimeType: string }> {
  const MAX_SAFE_RAW_BYTES = 2_850_000;

  // If the file is already a lightweight MP3/M4A/OGG safely under ~2.85MB (~3.8MB base64), send directly
  if (file.size <= MAX_SAFE_RAW_BYTES && (
    file.type.includes('mp3') || 
    file.type.includes('mpeg') || 
    file.type.includes('m4a') || 
    file.type.includes('ogg')
  )) {
    const base64 = await fileToBase64(file);
    return {
      base64,
      mimeType: file.type || 'audio/mp3',
    };
  }

  // Otherwise downsample mono WAV proportionally so JSON payload fits Vercel 4.5MB limits cleanly
  try {
    const durationSec = Math.max(1, audioBuffer.duration || 1);
    const maxRate16Bit = Math.floor(MAX_SAFE_RAW_BYTES / (durationSec * 2));
    const use8Bit = maxRate16Bit < 12000;
    const bitsPerSample: 16 | 8 = use8Bit ? 8 : 16;
    const chosenRate = use8Bit
      ? Math.max(8000, Math.min(16000, Math.floor(MAX_SAFE_RAW_BYTES / durationSec)))
      : Math.max(12000, Math.min(targetSampleRate, maxRate16Bit));

    const offlineCtx = new (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)(
      1,
      Math.ceil(durationSec * chosenRate),
      chosenRate
    );

    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(0);

    const resampledBuffer = await offlineCtx.startRendering();
    const wavBlob = audioBufferToWavBlob(resampledBuffer, bitsPerSample);

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve({
          base64: reader.result as string,
          mimeType: 'audio/wav',
        });
      };
      reader.onerror = reject;
      reader.readAsDataURL(wavBlob);
    });
  } catch (err) {
    console.warn('Audio downsampling fallback to original file:', err);
    const base64 = await fileToBase64(file);
    return {
      base64,
      mimeType: file.type || 'audio/mp3',
    };
  }
}

/**
 * Token-Free LRC & Enhanced LRC Parser
 * Parses standard [mm:ss.xx] and enhanced <mm:ss.xx> synced lyrics without any server or AI calls.
 */
export function parseLrcLyrics(lrcText: string, isRomaji: boolean = true): KaraokeLine[] {
  if (!lrcText || typeof lrcText !== 'string') return [];

  const rawLines = lrcText.split('\n');
  const lineTimestampRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{2,3}))?\]/g;
  const wordTagRegex = /<(\d{1,2}):(\d{2})(?:\.(\d{2,3}))?>/g;

  interface RawLrcEntry {
    time: number;
    text: string;
  }

  const entries: RawLrcEntry[] = [];

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) continue;

    // Check for metadata tags like [ti:], [ar:], [al:]
    if (/^\[(ti|ar|al|by|offset|length):/i.test(line)) continue;

    // Extract all line timestamps on this line
    const matches = Array.from(line.matchAll(lineTimestampRegex));
    if (matches.length === 0) continue;

    // Clean text by removing all [mm:ss.xx] tags
    const textWithoutLineTimes = line.replace(lineTimestampRegex, '').trim();
    if (!textWithoutLineTimes) continue;

    for (const match of matches) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const centisRaw = (match[3] || '0').slice(0, 2).padEnd(2, '0');
      const timeInSec = mins * 60 + secs + parseInt(centisRaw, 10) / 100;

      entries.push({
        time: Number(timeInSec.toFixed(2)),
        text: textWithoutLineTimes,
      });
    }
  }

  // Sort chronologically
  entries.sort((a, b) => a.time - b.time);
  if (entries.length === 0) return [];

  const nowTimestamp = Date.now();
  const formatted: KaraokeLine[] = [];

  for (let i = 0; i < entries.length; i++) {
    const current = entries[i];
    const next = entries[i + 1];

    let lineStart = current.time;
    let lineEnd = next ? Math.min(next.time, lineStart + 6.0) : lineStart + 3.5;
    if (lineEnd <= lineStart) {
      lineEnd = Number((lineStart + 2.5).toFixed(2));
    }

    // Check if enhanced word tags like <00:12.34> are present inside text
    const hasWordTags = wordTagRegex.test(current.text);
    wordTagRegex.lastIndex = 0; // reset regex index

    let cleanLineText = current.text.replace(wordTagRegex, '').trim();
    let words: any[] = [];

    if (hasWordTags) {
      // Parse enhanced LRC word timing
      const tokens = current.text.split(/(<\d{1,2}:\d{2}(?:\.\d{2,3})?>)/g).filter(Boolean);
      let currentWordTime = lineStart;

      for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
        const token = tokens[tIdx];
        const match = token.match(/<(\d{1,2}):(\d{2})(?:\.(\d{2,3}))?>/);
        if (match) {
          const mins = parseInt(match[1], 10);
          const secs = parseInt(match[2], 10);
          const centisRaw = (match[3] || '0').slice(0, 2).padEnd(2, '0');
          currentWordTime = mins * 60 + secs + parseInt(centisRaw, 10) / 100;
        } else {
          const wordText = token.trim();
          if (wordText) {
            const nextToken = tokens[tIdx + 1];
            const nextMatch = nextToken?.match(/<(\d{1,2}):(\d{2})(?:\.(\d{2,3}))?>/);
            let wEnd = currentWordTime + 0.35;
            if (nextMatch) {
              const mins = parseInt(nextMatch[1], 10);
              const secs = parseInt(nextMatch[2], 10);
              const centisRaw = (nextMatch[3] || '0').slice(0, 2).padEnd(2, '0');
              wEnd = mins * 60 + secs + parseInt(centisRaw, 10) / 100;
            }
            if (wEnd <= currentWordTime) wEnd = currentWordTime + 0.15;

            words.push({
              id: `word-${i}-${words.length}-${nowTimestamp}`,
              text: wordText,
              ruby: '',
              romanization: isRomaji ? wordText : '',
              japaneseText: isRomaji ? '' : wordText,
              translation: '',
              startTime: Number(currentWordTime.toFixed(2)),
              endTime: Number(wEnd.toFixed(2)),
              color: 'default',
            });
            currentWordTime = wEnd;
          }
        }
      }
    }

    // Fallback: If no word tags, split line text into words/tokens and distribute proportional to singing mora weight
    if (words.length === 0) {
      const rawTokens = isRomaji
        ? cleanLineText.split(/\s+/).filter(Boolean)
        : cleanLineText.split(/(\s+|[、。！？])/).map((s) => s.trim()).filter(Boolean);

      const tokens = rawTokens.length > 0 ? rawTokens : [cleanLineText];
      const distributed = distributeMoraWordTimings(tokens, lineStart, lineEnd);

      words = distributed.map((dw, wIdx) => ({
        id: `word-${i}-${wIdx}-${nowTimestamp}`,
        text: dw.text,
        ruby: '',
        romanization: isRomaji ? dw.text : '',
        japaneseText: isRomaji ? '' : dw.text,
        translation: '',
        startTime: dw.startTime,
        endTime: dw.endTime,
        color: 'default',
      }));
    }

    formatted.push({
      id: `line-${i}-${nowTimestamp}`,
      text: cleanLineText,
      romanization: isRomaji ? cleanLineText : '',
      japaneseText: isRomaji ? '' : cleanLineText,
      translation: '',
      startTime: lineStart,
      endTime: lineEnd,
      leadInDuration: 1.8,
      words,
    });
  }

  return recalculateAndCalibrateTimings(formatted);
}

/**
 * 100% Client-Side Web Audio Acoustic Signal & Vocal Energy Waveform Aligner
 * Analyzes audio energy peaks locally in browser memory without sending any audio to a server.
 */
export function acousticAlignLyrics(
  audioBuffer: AudioBuffer,
  lyricsLines: string[],
  isRomaji: boolean = true
): KaraokeLine[] {
  const duration = audioBuffer.duration;
  const channelData = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const nowTimestamp = Date.now();

  const validLyrics = lyricsLines.map((l) => l.trim()).filter(Boolean);
  if (validLyrics.length === 0) return [];

  const hopSec = 0.04;
  const env = computeVocalPresenceEnvelope(audioBuffer, hopSec);
  const rmsEnergies = env ? env.rms : new Float32Array(0);
  const numWindows = env ? env.numFrames : 0;
  const sortedRms = numWindows > 0 ? Float32Array.from(rmsEnergies).sort() : new Float32Array(0);
  const p20 = sortedRms[Math.floor(sortedRms.length * 0.2)] || 0;
  const p80 = sortedRms[Math.floor(sortedRms.length * 0.8)] || (env?.maxRms || 0) * 0.5;
  // Adaptive vocal threshold based on percentile spread
  const threshold = Math.max((env?.globalNoiseFloor || 0.002) * 1.8, p20 + (p80 - p20) * 0.24);

  // Find active vocal ranges (where vocal-band energy exceeds threshold)
  interface TimeRange {
    start: number;
    end: number;
  }
  const activeRanges: TimeRange[] = [];
  let inVocal = false;
  let rangeStart = 0;
  const silenceWindowsForSplit = 10; // ~400ms pause indicates phrase split
  let consecutiveSilence = 0;

  for (let i = 0; i < numWindows; i++) {
    const isAbove = rmsEnergies[i] > threshold;
    const time = i * hopSec;

    if (isAbove) {
      consecutiveSilence = 0;
      if (!inVocal) {
        inVocal = true;
        rangeStart = Math.max(0, time - 0.08);
      }
    } else {
      if (inVocal) {
        consecutiveSilence++;
        if (consecutiveSilence >= silenceWindowsForSplit || i === numWindows - 1) {
          inVocal = false;
          const rangeEnd = Math.max(rangeStart + 0.3, time - consecutiveSilence * hopSec + 0.08);
          if (rangeEnd - rangeStart >= 0.3) {
            activeRanges.push({ start: rangeStart, end: rangeEnd });
          }
        }
      }
    }
  }

  // Weight plain acoustic distribution by phonetic mora count instead of equal fixed time steps
  const lineMoraWeights = validLyrics.map((l) => Math.max(2, estimateVocalMoraCount(l)));
  const totalMora = lineMoraWeights.reduce((a, b) => a + b, 0) || validLyrics.length;
  const firstActiveStart = activeRanges.length > 0 ? Math.min(Math.max(0.2, duration * 0.15), activeRanges[0].start) : 1.0;
  const lastActiveEnd = activeRanges.length > 0 ? Math.max(duration - 0.5, activeRanges[activeRanges.length - 1].end) : Math.max(10, duration - 1.5);
  const usableDuration = Math.max(validLyrics.length * 1.1, lastActiveEnd - firstActiveStart);
  let accMora = 0;

  const resultLines: KaraokeLine[] = validLyrics.map((lineText, lineIdx) => {
    let lineStart = 0;
    let lineEnd = 0;

    // Use detected acoustic range if available
    if (activeRanges.length >= validLyrics.length) {
      const range = activeRanges[Math.floor((lineIdx / validLyrics.length) * activeRanges.length)];
      lineStart = range.start;
      lineEnd = range.end;
    } else {
      const frac0 = accMora / totalMora;
      accMora += lineMoraWeights[lineIdx];
      const frac1 = accMora / totalMora;
      lineStart = Number((firstActiveStart + frac0 * usableDuration).toFixed(2));
      lineEnd = Number((firstActiveStart + frac1 * usableDuration - 0.06).toFixed(2));
    }

    if (lineEnd <= lineStart + 0.25) {
      lineEnd = Number((lineStart + 1.8).toFixed(2));
    }

    // Split line into words and distribute by phonetic mora weight
    const tokens = isRomaji
      ? lineText.split(/\s+/).filter(Boolean)
      : lineText.split(/(\s+|[、。！？])/).map((s) => s.trim()).filter(Boolean);

    const wordsList = tokens.length > 0 ? tokens : [lineText];
    const distributedWords = distributeMoraWordTimings(wordsList, lineStart, lineEnd);

    const words = distributedWords.map((dw, wIdx) => ({
      id: `acoustic-word-${lineIdx}-${wIdx}-${nowTimestamp}`,
      text: dw.text,
      ruby: '',
      romanization: isRomaji ? dw.text : '',
      japaneseText: isRomaji ? '' : dw.text,
      translation: '',
      startTime: dw.startTime,
      endTime: dw.endTime,
      color: 'default',
    }));

    return {
      id: `acoustic-line-${lineIdx}-${nowTimestamp}`,
      text: lineText,
      romanization: isRomaji ? lineText : '',
      japaneseText: isRomaji ? '' : lineText,
      translation: '',
      startTime: Number(lineStart.toFixed(2)),
      endTime: Number(lineEnd.toFixed(2)),
      leadInDuration: 1.8,
      words,
    };
  });

  return recalculateAndCalibrateTimings(refineTimingsWithAudioEnvelope(resultLines, audioBuffer), duration);
}

/**
 * Aligns already-drafted KaraokeLine[] (e.g., from No-AI Wiki / Reference / fallback) against
 * real vocal activity clusters in a decoded AudioBuffer, then refines per-line & per-word peaks.
 */
export function alignDraftLinesToAudioWaveform(
  lines: KaraokeLine[],
  audioBuffer?: AudioBuffer | null,
  hasSyncedAnchors: boolean = true
): KaraokeLine[] {
  if (!lines || lines.length === 0 || !audioBuffer || audioBuffer.length === 0) {
    return lines || [];
  }

  if (hasSyncedAnchors) {
    return refineTimingsWithAudioEnvelope(lines, audioBuffer);
  }

  const duration = audioBuffer.duration || audioBuffer.length / (audioBuffer.sampleRate || 44100);
  if (!duration || duration < 8 || lines.length < 3) {
    return refineTimingsWithAudioEnvelope(lines, audioBuffer);
  }

  const hopSec = 0.04;
  const env = computeVocalPresenceEnvelope(audioBuffer, hopSec);
  if (!env) return refineTimingsWithAudioEnvelope(lines, audioBuffer);

  const sortedRms = Float32Array.from(env.rms).sort();
  const p20 = sortedRms[Math.floor(sortedRms.length * 0.2)] || env.globalNoiseFloor;
  const p82 = sortedRms[Math.floor(sortedRms.length * 0.82)] || env.maxRms * 0.55;
  const activeThresh = Math.max(env.globalNoiseFloor * 1.9, p20 + (p82 - p20) * 0.22);

  // Detect sustained vocal entry (ignore <0.4s percussion hits during intro) & sustained decay
  let acousticStart = lines[0].startTime;
  const minLookFrames = Math.floor(0.4 / hopSec);
  for (let f = 0; f < env.numFrames - minLookFrames; f++) {
    let hot = 0;
    for (let k = 0; k < minLookFrames; k++) {
      if (env.rms[f + k] >= activeThresh) hot++;
    }
    if (hot >= Math.ceil(minLookFrames * 0.7)) {
      acousticStart = Math.max(0.2, Math.min(duration * 0.35, f * hopSec - 0.05));
      break;
    }
  }

  let acousticEnd = lines[lines.length - 1].endTime;
  for (let f = env.numFrames - 1; f >= minLookFrames; f--) {
    let hot = 0;
    for (let k = 0; k < minLookFrames; k++) {
      if (env.rms[f - k] >= activeThresh * 0.85) hot++;
    }
    if (hot >= Math.ceil(minLookFrames * 0.6)) {
      acousticEnd = Math.min(duration - 0.2, Math.max(acousticStart + lines.length * 0.8, (f + 2) * hopSec));
      break;
    }
  }

  const draftStart = Math.max(0, lines[0].startTime);
  const draftEnd = Math.max(draftStart + 1, lines[lines.length - 1].endTime);
  const draftSpan = draftEnd - draftStart;
  const targetSpan = acousticEnd - acousticStart;

  if (targetSpan > lines.length * 0.7 && draftSpan > 1 && (Math.abs(acousticStart - draftStart) > 1.2 || Math.abs(targetSpan - draftSpan) > 2.5)) {
    const scale = targetSpan / draftSpan;
    const mapped = lines.map((line) => {
      const s = Number((acousticStart + (line.startTime - draftStart) * scale).toFixed(3));
      const e = Number(Math.max(s + 0.25, acousticStart + (line.endTime - draftStart) * scale).toFixed(3));
      const oldLineSpan = Math.max(0.05, line.endTime - line.startTime);
      const newLineSpan = Math.max(0.05, e - s);
      const words = (line.words || []).map((w) => {
        const f0 = Math.max(0, Math.min(1, (w.startTime - line.startTime) / oldLineSpan));
        const f1 = Math.max(f0, Math.min(1, (w.endTime - line.startTime) / oldLineSpan));
        const ws = Number((s + f0 * newLineSpan).toFixed(3));
        const we = Number(Math.max(ws + 0.03, s + f1 * newLineSpan).toFixed(3));
        return { ...w, startTime: ws, endTime: we };
      });
      return { ...line, startTime: s, endTime: e, words };
    });
    return refineTimingsWithAudioEnvelope(mapped, audioBuffer);
  }

  return refineTimingsWithAudioEnvelope(lines, audioBuffer);
}

/**
 * Extracts and separates song title and artist from an audio file name
 */
export function parseAudioFileName(fileName: string): { title: string; artist: string } {
  if (!fileName) return { title: '', artist: '' };
  const nameWithoutExt = fileName.replace(/\.[^/.]+$/, '').trim();
  let artist = '';
  let title = nameWithoutExt;

  // Handle common separators: " - ", " — ", " – "
  const dashMatch = nameWithoutExt.match(/^(.*?)\s*(?:[-–—])\s*(.*?)$/);
  if (dashMatch) {
    artist = dashMatch[1].trim();
    title = dashMatch[2].trim();
  } else if (nameWithoutExt.includes('_')) {
    const parts = nameWithoutExt.split('_').filter(Boolean);
    if (parts.length >= 2) {
      artist = parts[0].trim();
      title = parts.slice(1).join(' ').trim();
    }
  }

  // Remove common media tags like [MV], [Official Music Video], (Audio), (Lyric Video), etc.
  const tagRegex = /\s*[\(\[](?:official\s*(?:music\s*)?video|mv|audio|hd|lyrics?|full\s*ver(?:sion)?|karaoke|cover|remix|feat\.?.*?)[\)\]]/gi;
  title = title.replace(tagRegex, '').trim();
  artist = artist.replace(tagRegex, '').trim();

  return {
    title: title || nameWithoutExt,
    artist: artist,
  };
}

